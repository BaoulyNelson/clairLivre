// ============================================================================
// ÉTAT GLOBAL TYPÉ (ZUSTAND) — CLAIRLIVRE (100 % API, ZÉRO localStorage)
// Assemble les modules d'actions atomiques validées en partie double et
// synchronise toute session et persistance avec l'API REST (/api/v1/...).
// ============================================================================

import { create } from 'zustand';
import { ajouterJournalAuditScelle, identifiantSuivantMoteur } from '../moteur/moteurComptable';
import { clientApi, definirContexteApi, type ReponseMonAbonnementApi } from '../services/clientApi';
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
import type {
  CodeLangue,
  ConfigPlateforme,
  DossierEntreprise,
  PlanAbonnement,
  TypeRole,
} from '../types/comptabilite';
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
import type {
  ContexteActionsMagasin,
  EtatMagasinApplication,
  MessageNotification,
} from './typesMagasin';

export type { EtatMagasinApplication, MessageNotification, TypeModaleRapide } from './typesMagasin';

function obtenirEmailUtilisateurDansEspace(ws: InstantaneEspace, userId: string): string {
  for (const comp of Object.values(ws.companies || {})) {
    const match = (comp.users || []).find((u) => u.id === userId);
    if (match?.email) return match.email.trim().toLowerCase();
  }
  const su = (ws.platformSuperusers || []).find((u) => u.id === userId);
  if (su?.email) return su.email.trim().toLowerCase();
  const sansEntreprise = (ws.unattachedUsers || []).find((u) => u.id === userId);
  return sansEntreprise?.email ? sansEntreprise.email.trim().toLowerCase() : '';
}

let promesseRafraichirAbonnementEnCours: Promise<ReponseMonAbonnementApi | null> | null = null;
let dernierePeriodeAnalytiquePlateforme: 'day' | 'week' | 'month' = 'week';
let cachePlateformeSource: Partial<ConfigPlateforme> | undefined = undefined;
let cachePlateformeFusionnee: ConfigPlateforme | null = null;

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
  const notificationsSuccesEnAttente = new Map<
    symbol,
    Omit<MessageNotification, 'id'>[]
  >();
  let jetonModificationActive: symbol | null = null;

  const ajouterNotification = (notification: Omit<MessageNotification, 'id'>) => {
    const id = identifiantSuivantMoteur('toast');
    set((s) => ({ toasts: [...s.toasts.slice(-3), { ...notification, id }] }));
    setTimeout(() => {
      get().fermerNotification(id);
    }, 6000);
  };

  const sauvegarderInstantaneAvecRetour = async (
    espaceSuivant: InstantaneEspace,
    precedent?: InstantaneEspace,
    options?: { silencieux?: boolean }
  ): Promise<ResultatSauvegardeApi> => {
    const res = await serviceDonnees.sauvegarderVersApi(espaceSuivant, precedent);
    if (res.ok) {
      if (get().workspace === espaceSuivant && get().saveError) {
        set({ saveError: null });
      }
      return res;
    }
    const message =
      res.error ||
      "Impossible d'enregistrer sur le serveur. Aucune modification n'a été sauvegardée.";
    const instantaneToujoursActif = get().workspace === espaceSuivant;
    if (precedent && instantaneToujoursActif) {
      synchroniserClasseModeSombre(precedent.darkMode);
      set({ workspace: precedent, saveError: message });
    } else if (instantaneToujoursActif) {
      set({ saveError: message });
    }
    if (!options?.silencieux && instantaneToujoursActif) {
      get().afficherNotification({
        title: obtenirDictionnaire().notifications.enregistrementRefuse,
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

    const jeton = Symbol('modification-entreprise');
    notificationsSuccesEnAttente.set(jeton, []);
    jetonModificationActive = jeton;
    void Promise.resolve().then(() => {
      if (jetonModificationActive === jeton) {
        jetonModificationActive = null;
      }
    });

    const resultat = await sauvegarderInstantaneAvecRetour(espaceSuivant, precedent);
    const notifications = notificationsSuccesEnAttente.get(jeton) || [];
    notificationsSuccesEnAttente.delete(jeton);
    if (resultat.ok) {
      const instantaneToujoursActif = get().workspace === espaceSuivant;
      for (const notification of notifications) {
        ajouterNotification(
          instantaneToujoursActif || !notification.canUndo
            ? notification
            : { ...notification, canUndo: false }
        );
      }
    }
    return resultat;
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
    postLoginSplashActive: false,
    postLoginSyncCompleted: false,
    splashStage: 'session',
    splashError: null,
    viewingPublicLanding: false,
    logoutModalOpen: false,
    newCompanyModalOpen: false,
    pendingPhoneChallenge: null,
    currentUserId: '',
    currentUserRole: 'Employé',
    currentUserName: '',
    currentUserAvatarDataUrl: '',
    currentUserGooglePictureUrl: '',
    isSuperuser: false,
    isStaff: false,
    platformRole: '',
    require2faSetup: false,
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
      set({ splashStage: 'session', splashError: null });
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
        if (res.networkError) {
          set({
            apiReady: true,
            splashStage: 'error',
            splashError:
              res.errorMessage ||
              obtenirDictionnaire().notifications.impossibleContacterServeur,
          });
          return;
        }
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
        const platformRole = authentifie ? String(res.platformRole || '').trim().toLowerCase() : '';
        const aAccesPlateforme = isSuperuser || Boolean(platformRole);
        const emailConnecte =
          res.currentUserEmail?.trim().toLowerCase() ||
          (res.currentUserId
            ? obtenirEmailUtilisateurDansEspace(wsAvecPlateforme, res.currentUserId)
            : '');
        const attachedCompaniesCount = authentifie
          ? res.attachedCompaniesCount ??
            Object.values(wsAvecPlateforme.companies || {}).filter((c) =>
              Boolean(trouverMembreDansEntreprise(c, res.currentUserId || '', emailConnecte))
            ).length
          : 0;
        const estSuperuserSansDossier = authentifie && aAccesPlateforme && attachedCompaniesCount === 0;
        const estUtilisateurSansDossier = authentifie && !aAccesPlateforme && attachedCompaniesCount === 0;
        const estSansDossier = estSuperuserSansDossier || estUtilisateurSansDossier;

        if (res.sessionToken) {
          definirContexteApi({
            token: res.sessionToken,
            companyId: estSansDossier ? null : wsAvecPlateforme.activeCompanyId,
          });
        } else {
          definirContexteApi({
            companyId: estSansDossier ? null : wsAvecPlateforme.activeCompanyId,
          });
        }

        const compActive = wsAvecPlateforme.companies[wsAvecPlateforme.activeCompanyId];
        const userActif =
          (res.currentUserId
            ? trouverMembreDansEntreprise(compActive, res.currentUserId, emailConnecte)
            : undefined) ||
          compActive?.users.find((u) => u.isActive) ||
          compActive?.users[0];
        const utilisateurSansEntreprise = estUtilisateurSansDossier
          ? (wsAvecPlateforme.unattachedUsers || []).find(
              (u) =>
                u.id === res.currentUserId ||
                (emailConnecte !== '' && (u.email || '').trim().toLowerCase() === emailConnecte)
            )
          : undefined;

        const roleFinal: TypeRole = authentifie
          ? res.currentUserRole ||
            userActif?.role ||
            (estUtilisateurSansDossier ? 'Propriétaire' : 'Employé')
          : 'Employé';
        let routeFinale = nav.route || get().activeRoute;
        let subTabFinal = nav.subTab;

        if (authentifie) {
          if (estSuperuserSansDossier) {
            if (!['admin-plateforme', 'aide', 'profil'].includes(routeFinale)) {
              routeFinale = res.nextRoute === 'admin-plateforme' ? res.nextRoute : 'admin-plateforme';
              subTabFinal = null;
            }
          } else if (estUtilisateurSansDossier) {
            if (!['creer-entreprise', 'aide', 'profil'].includes(routeFinale)) {
              routeFinale = 'creer-entreprise';
              subTabFinal = null;
            }
          } else if (
            routeFinale === 'creer-entreprise' ||
            !peutAccederRoute(roleFinal, routeFinale, aAccesPlateforme)
          ) {
            routeFinale =
              res.nextRoute && res.nextRoute !== 'creer-entreprise'
                ? res.nextRoute
                : obtenirRouteParDefautRole(roleFinal, aAccesPlateforme, false, false);
            subTabFinal = null;
          }
          if (typeof window !== 'undefined') {
            window.location.hash = construireHashNavigation(
              routeFinale,
              estSansDossier ? null : wsAvecPlateforme.activeCompanyId,
              subTabFinal
            );
          }
        }

        const uidFinal = authentifie
          ? res.currentUserId || userActif?.id || utilisateurSansEntreprise?.id || ''
          : '';
        const { workspace: wsFinal, doitSauvegarder: doitSauvegarderLangue } = authentifie
          ? finaliserLangueApresAuthentification(
              wsAvecPlateforme,
              uidFinal,
              estSansDossier
            )
          : (() => {
              synchroniserContexteRegional(wsAvecPlateforme, undefined, false);
              return { workspace: wsAvecPlateforme, doitSauvegarder: false };
            })();
        const suActif = isSuperuser
          ? (wsFinal.platformSuperusers || []).find((u) => u.id === uidFinal)
          : undefined;
        const avatarSqlServeur = authentifie
          ? res.currentUserAvatarDataUrl ??
            userActif?.avatarDataUrl ??
            suActif?.avatarDataUrl ??
            utilisateurSansEntreprise?.avatarDataUrl ??
            ''
          : '';
        const avatarGoogleServeur = authentifie ? res.currentUserGooglePictureUrl || '' : '';
        const doitChangerMdpInit = authentifie && Boolean(res.mustChangePassword);
        // This rehydration also runs after mutations; only auth actions activate the login splash.
        set({
          workspace: wsFinal,
          isAuthenticated: authentifie,
          apiReady: true,
          postLoginSplashActive: false,
          postLoginSyncCompleted: true,
          splashStage: 'ready',
          splashError: null,
          currentUserId: uidFinal,
          currentUserName: authentifie
            ? res.currentUserName || userActif?.name || utilisateurSansEntreprise?.name || ''
            : '',
          currentUserAvatarDataUrl: avatarSqlServeur,
          currentUserGooglePictureUrl: avatarGoogleServeur,
          currentUserRole: roleFinal,
          isSuperuser,
          isStaff,
          platformRole,
          require2faSetup: authentifie ? Boolean(res.require2faSetup) : false,
          attachedCompaniesCount,
          saveError: res.migrationSaveError || null,
          mustChangePassword: doitChangerMdpInit,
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
          const tachesSyncInit: Promise<unknown>[] = [];
          if (doitSauvegarderLangue && !estSansDossier) {
            tachesSyncInit.push(serviceDonnees.sauvegarderVersApi(wsFinal));
          }
          if (estSuperuserSansDossier) {
            tachesSyncInit.push(get().chargerApercuPlateformeAdmin());
          } else if (!estUtilisateurSansDossier) {
            tachesSyncInit.push(get().rafraichirMonAbonnement());
          }
          tachesSyncInit.push(get().rafraichirMesInvitations());
          void Promise.allSettled(tachesSyncInit);
        } else {
          void get().chargerPlansPublics();
        }
      } catch {
        set({
          apiReady: true,
          splashStage: 'error',
          splashError: obtenirDictionnaire().notifications.impossibleContacterServeur,
        });
      }
    },

    terminerSplashConnexion: () =>
      set({
        postLoginSplashActive: false,
        postLoginSyncCompleted: true,
        splashStage: 'ready',
        splashError: null,
      }),

    revenirAConnexionDepuisSplash: () => {
      definirContexteApi({ token: null, companyId: null });
      if (typeof window !== 'undefined') {
        window.location.hash = '#/';
      }
      set({
        apiReady: true,
        isAuthenticated: false,
        postLoginSplashActive: false,
        postLoginSyncCompleted: false,
        splashStage: 'ready',
        splashError: null,
        viewingPublicLanding: false,
      });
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
      const sansEntreprise = (etat.workspace.unattachedUsers || []).find(
        (u) => u.id === uid || (email !== '' && (u.email || '').trim().toLowerCase() === email)
      );
      if (sansEntreprise) {
        return {
          id: sansEntreprise.id,
          name: sansEntreprise.name || etat.currentUserName,
          email: sansEntreprise.email,
          username: sansEntreprise.username,
          phone: sansEntreprise.phone,
          phoneE164: sansEntreprise.phoneE164,
          phoneVerified: sansEntreprise.phoneVerified,
          role: (sansEntreprise.role as TypeRole) || 'Propriétaire',
          preferredLanguage: sansEntreprise.preferredLanguage,
          jobTitle: sansEntreprise.jobTitle,
          bio: sansEntreprise.bio,
          avatarDataUrl: sansEntreprise.avatarDataUrl,
          isActive: sansEntreprise.isActive !== false,
          authProvider:
            sansEntreprise.authProvider === 'google'
              ? 'google'
              : sansEntreprise.authProvider === 'local'
                ? 'local'
                : undefined,
          googleEmail: sansEntreprise.googleEmail,
          hasUsablePassword: sansEntreprise.hasUsablePassword,
          mustChangePassword: sansEntreprise.mustChangePassword,
          passwordUpdatedAt: sansEntreprise.passwordUpdatedAt || undefined,
          lastLoginAt: sansEntreprise.lastLoginAt || '',
          twoFactorEnabled: Boolean(sansEntreprise.twoFactorEnabled),
        };
      }
      return comp?.users.find((u) => u.isActive) || comp?.users[0];
    },

    obtenirConfigPlateforme: (): ConfigPlateforme => {
      const source = get().workspace.platform;
      if (cachePlateformeFusionnee && source === cachePlateformeSource) {
        return cachePlateformeFusionnee;
      }
      cachePlateformeSource = source;
      cachePlateformeFusionnee = {
        ...CONFIG_PLATEFORME_DEFAUT,
        ...(source || {}),
      };
      return cachePlateformeFusionnee;
    },

    definirRoute: (route, sousOnglet = null) => {
      const etat = get();
      const aAccesPlateforme = etat.isSuperuser || Boolean(etat.platformRole);
      const estSuperuserSansDossier =
        etat.isAuthenticated && aAccesPlateforme && etat.attachedCompaniesCount === 0;
      const estUtilisateurSansDossier =
        etat.isAuthenticated && !aAccesPlateforme && etat.attachedCompaniesCount === 0;
      const estSansDossier = estSuperuserSansDossier || estUtilisateurSansDossier;
      let routeFinale = route;
      let ongletFinal = sousOnglet;

      if (etat.isAuthenticated) {
        if (estSuperuserSansDossier) {
          if (!['admin-plateforme', 'aide', 'profil'].includes(routeFinale)) {
            routeFinale = 'admin-plateforme';
            ongletFinal = null;
          }
        } else if (estUtilisateurSansDossier) {
          if (!['creer-entreprise', 'aide', 'profil'].includes(routeFinale)) {
            routeFinale = 'creer-entreprise';
            ongletFinal = null;
          }
        } else if (
          routeFinale === 'creer-entreprise' ||
          !peutAccederRoute(etat.currentUserRole, routeFinale, aAccesPlateforme)
        ) {
          routeFinale = obtenirRouteParDefautRole(
            etat.currentUserRole,
            aAccesPlateforme,
            false,
            false
          );
          ongletFinal = null;
          if (route !== 'creer-entreprise') {
            etat.afficherNotification({
              title: obtenirDictionnaire().notifications.accesNonAutorise,
              description: traduire('notifications.roleRedirigeTableauBord', {
                role: traduire(`roles.${etat.currentUserRole}`, etat.currentUserRole),
              }),
              variant: 'info',
            });
          }
        }
      }

      if (typeof window !== 'undefined') {
        window.location.hash = construireHashNavigation(
          routeFinale,
          estSansDossier || routeFinale === 'admin-plateforme'
            ? null
            : etat.workspace.activeCompanyId,
          ongletFinal
        );
      }
      set({ activeRoute: routeFinale, activeSubTab: ongletFinal });
    },

    definirSousOnglet: (onglet) => {
      const etat = get();
      const estSansDossier = etat.isAuthenticated && etat.attachedCompaniesCount === 0;
      if (etat.isAuthenticated && typeof window !== 'undefined') {
        window.location.hash = construireHashNavigation(
          etat.activeRoute,
          estSansDossier || etat.activeRoute === 'admin-plateforme'
            ? null
            : etat.workspace.activeCompanyId,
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
        const platformRole = String(res.platformRole || '').trim().toLowerCase();
        const aAccesPlateforme = isSuperuser || Boolean(platformRole);
        const attachedCompaniesCount =
          res.attachedCompaniesCount ??
          Object.values(ws.companies || {}).filter((c) =>
            (c.users || []).some((u) => u.id === res.currentUserId)
          ).length;
        const estSuperuserSansDossier = aAccesPlateforme && attachedCompaniesCount === 0;
        const estUtilisateurSansDossier = !aAccesPlateforme && attachedCompaniesCount === 0;
        const estSansDossier = estSuperuserSansDossier || estUtilisateurSansDossier;
        const compActive = ws.companies[ws.activeCompanyId];
        const routeCible =
          res.nextRoute ||
          (estSuperuserSansDossier
            ? 'admin-plateforme'
            : estUtilisateurSansDossier
              ? 'creer-entreprise'
              : 'tableau-de-bord');
        if (estSansDossier) {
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
            estSansDossier ? null : ws.activeCompanyId
          );
        }
        const uidFinal = res.currentUserId || get().currentUserId;
        const { workspace: wsFinal, doitSauvegarder: doitSauvegarderLangue } =
          finaliserLangueApresAuthentification(ws, uidFinal, estSansDossier);
        const doitChangerMdp = Boolean(res.mustChangePassword);
        set({
          workspace: wsFinal,
          isAuthenticated: true,
          postLoginSplashActive: !doitChangerMdp,
          postLoginSyncCompleted: doitChangerMdp,
          splashStage: doitChangerMdp ? 'ready' : 'company',
          splashError: null,
          viewingPublicLanding: false,
          logoutModalOpen: false,
          pendingPhoneChallenge: null,
          currentUserId: uidFinal,
          currentUserName: res.currentUserName || get().currentUserName,
          currentUserRole:
            res.currentUserRole || (estUtilisateurSansDossier ? 'Propriétaire' : get().currentUserRole),
          isSuperuser,
          isStaff,
          platformRole,
          require2faSetup: Boolean(res.require2faSetup),
          attachedCompaniesCount,
          mustChangePassword: doitChangerMdp,
          pendingInvitations: res.pendingInvitations || [],
          activeRoute: routeCible,
          activeSubTab: null,
        });
        if (!doitChangerMdp) {
          const tachesSync: Promise<unknown>[] = [];
          if (doitSauvegarderLangue && !estSansDossier) {
            tachesSync.push(serviceDonnees.sauvegarderVersApi(wsFinal));
          }
          if (estSuperuserSansDossier) {
            tachesSync.push(get().chargerApercuPlateformeAdmin());
          } else if (!estUtilisateurSansDossier) {
            tachesSync.push(get().rafraichirMonAbonnement());
          }
          tachesSync.push(get().rafraichirMesInvitations());
          void Promise.allSettled(tachesSync).then(() => {
            set({ splashStage: 'indicators' });
            queueMicrotask(() => {
              set({ postLoginSyncCompleted: true, splashStage: 'ready' });
            });
          });
        }
        get().afficherNotification({
          title: traduire('notifications.bienvenue', {
            nom: res.currentUserName || get().currentUserName,
          }),
          description: estSuperuserSansDossier
            ? obtenirDictionnaire().notifications.sessionSuperuserOuverte
            : estUtilisateurSansDossier
              ? 'Votre compte est prêt. Créez votre première entreprise pour démarrer.'
              : traduire('notifications.sessionApiOuverte', {
                  nom: compActive?.settings.name || 'ClairLivre',
                }),
          variant: estUtilisateurSansDossier ? 'info' : 'succes',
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
        const platformRole = String(res.platformRole || '').trim().toLowerCase();
        const aAccesPlateforme = isSuperuser || Boolean(platformRole);
        const attachedCompaniesCount =
          res.attachedCompaniesCount ??
          Object.values(ws.companies || {}).filter((c) =>
            (c.users || []).some((u) => u.id === res.currentUserId)
          ).length;
        const estSuperuserSansDossier = aAccesPlateforme && attachedCompaniesCount === 0;
        const estUtilisateurSansDossier = !aAccesPlateforme && attachedCompaniesCount === 0;
        const estSansDossier = estSuperuserSansDossier || estUtilisateurSansDossier;
        const compActive = ws.companies[ws.activeCompanyId];
        const routeCible =
          res.nextRoute ||
          (estSuperuserSansDossier
            ? 'admin-plateforme'
            : estUtilisateurSansDossier
              ? 'creer-entreprise'
              : 'tableau-de-bord');
        if (estSansDossier) {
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
            estSansDossier ? null : ws.activeCompanyId
          );
        }
        const uidFinal = res.currentUserId || get().currentUserId;
        const { workspace: wsFinal, doitSauvegarder: doitSauvegarderLangue } =
          finaliserLangueApresAuthentification(ws, uidFinal, estSansDossier);
        const doitChangerMdpOtp = Boolean(res.mustChangePassword);
        set({
          workspace: wsFinal,
          isAuthenticated: true,
          postLoginSplashActive: !doitChangerMdpOtp,
          postLoginSyncCompleted: doitChangerMdpOtp,
          splashStage: doitChangerMdpOtp ? 'ready' : 'company',
          splashError: null,
          viewingPublicLanding: false,
          logoutModalOpen: false,
          pendingPhoneChallenge: null,
          currentUserId: uidFinal,
          currentUserName: res.currentUserName || get().currentUserName,
          currentUserRole:
            res.currentUserRole || (estUtilisateurSansDossier ? 'Propriétaire' : get().currentUserRole),
          isSuperuser,
          isStaff,
          platformRole,
          require2faSetup: Boolean(res.require2faSetup),
          attachedCompaniesCount,
          mustChangePassword: doitChangerMdpOtp,
          pendingInvitations: res.pendingInvitations || [],
          activeRoute: routeCible,
          activeSubTab: null,
        });
        if (!doitChangerMdpOtp) {
          const tachesSyncOtp: Promise<unknown>[] = [];
          if (doitSauvegarderLangue && !estSansDossier) {
            tachesSyncOtp.push(serviceDonnees.sauvegarderVersApi(wsFinal));
          }
          if (estSuperuserSansDossier) {
            tachesSyncOtp.push(get().chargerApercuPlateformeAdmin());
          } else if (!estUtilisateurSansDossier) {
            tachesSyncOtp.push(get().rafraichirMonAbonnement());
          }
          tachesSyncOtp.push(get().rafraichirMesInvitations());
          void Promise.allSettled(tachesSyncOtp).then(() => {
            set({ splashStage: 'indicators' });
            queueMicrotask(() => {
              set({ postLoginSyncCompleted: true, splashStage: 'ready' });
            });
          });
        }
        get().afficherNotification({
          title: traduire('notifications.bienvenue', {
            nom: res.currentUserName || get().currentUserName,
          }),
          description: estSuperuserSansDossier
            ? obtenirDictionnaire().notifications.connexionSmsSuperuser
            : estUtilisateurSansDossier
              ? 'Votre compte est prêt. Créez votre première entreprise pour démarrer.'
              : traduire('notifications.connexionSmsValidee', {
                  nom: compActive?.settings.name || 'ClairLivre',
                }),
          variant: estUtilisateurSansDossier ? 'info' : 'succes',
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
        const doitChangerMdpInscription = Boolean(res.mustChangePassword);
        set({
          workspace: wsFinal,
          isAuthenticated: true,
          postLoginSplashActive: !doitChangerMdpInscription,
          postLoginSyncCompleted: doitChangerMdpInscription,
          splashStage: doitChangerMdpInscription ? 'ready' : 'company',
          splashError: null,
          viewingPublicLanding: false,
          logoutModalOpen: false,
          currentUserId: uidFinal,
          currentUserName: res.currentUserName || parametres.fullName,
          currentUserRole: res.currentUserRole || 'Propriétaire',
          attachedCompaniesCount: res.attachedCompaniesCount ?? 1,
          mustChangePassword: doitChangerMdpInscription,
          pendingInvitations: res.pendingInvitations || [],
          activeRoute: routeCible,
          activeSubTab: null,
          onboardingOpen: !attentePaiement,
        });
        const tachesSyncInscription: Promise<unknown>[] = [];
        if (doitSauvegarderLangue) {
          tachesSyncInscription.push(serviceDonnees.sauvegarderVersApi(wsFinal));
        }
        tachesSyncInscription.push(get().rafraichirMonAbonnement());
        tachesSyncInscription.push(get().rafraichirMesInvitations());
        void Promise.allSettled(tachesSyncInscription).then(() => {
          set({ splashStage: 'indicators' });
          queueMicrotask(() => {
            set({ postLoginSyncCompleted: true, splashStage: 'ready' });
          });
        });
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
        const doitChangerMdpInv = Boolean(res.mustChangePassword);
        set({
          workspace: wsFinal,
          isAuthenticated: true,
          postLoginSplashActive: !doitChangerMdpInv,
          postLoginSyncCompleted: doitChangerMdpInv,
          splashStage: doitChangerMdpInv ? 'ready' : 'company',
          splashError: null,
          viewingPublicLanding: false,
          logoutModalOpen: false,
          currentUserId: uid,
          currentUserName:
            res.currentUserName || parametres.fullName || parametres.email || parametres.codeOrEmail,
          currentUserRole: res.currentUserRole || get().currentUserRole,
          isSuperuser: Boolean(res.isSuperuser),
          isStaff: Boolean(res.isStaff),
          attachedCompaniesCount: attachedCount,
          mustChangePassword: doitChangerMdpInv,
          pendingInvitations: res.pendingInvitations || [],
          activeRoute: 'tableau-de-bord',
          activeSubTab: null,
        });
        const tachesSyncInv: Promise<unknown>[] = [];
        if (doitSauvegarderLangue) {
          tachesSyncInv.push(serviceDonnees.sauvegarderVersApi(wsFinal));
        }
        tachesSyncInv.push(get().rafraichirMonAbonnement());
        tachesSyncInv.push(get().rafraichirMesInvitations());
        void Promise.allSettled(tachesSyncInv).then(() => {
          set({ splashStage: 'indicators' });
          queueMicrotask(() => {
            set({ postLoginSyncCompleted: true, splashStage: 'ready' });
          });
        });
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
        const jetonRecu = res.sessionToken || res.access;
        if (
          res.status === 'onboarding_required' &&
          !jetonRecu &&
          !res.currentUserId &&
          !res.workspace
        ) {
          return {
            ok: true,
            status: 'onboarding_required',
            nextRoute: res.nextRoute || 'creer-entreprise',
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
        const platformRole = String(res.platformRole || '').trim().toLowerCase();
        const aAccesPlateforme = isSuperuser || Boolean(platformRole);
        const attachedCompaniesCount =
          res.attachedCompaniesCount ??
          Object.values(ws.companies || {}).filter((c) =>
            (c.users || []).some((u) => u.id === res.currentUserId)
          ).length;
        const estSuperuserSansDossier = aAccesPlateforme && attachedCompaniesCount === 0;
        const estUtilisateurSansDossier = !aAccesPlateforme && attachedCompaniesCount === 0;
        const estSansDossier = estSuperuserSansDossier || estUtilisateurSansDossier;
        const comp = ws.companies[ws.activeCompanyId];
        const statutSub = res.subscription?.status || comp?.subscription?.status;
        const attentePaiement =
          res.mode === 'created' && (Boolean(res.payment) || statutSub === 'en_attente_paiement');
        const routeCible =
          res.nextRoute ||
          (estSuperuserSansDossier
            ? 'admin-plateforme'
            : estUtilisateurSansDossier
              ? 'creer-entreprise'
              : attentePaiement
                ? 'abonnement'
                : 'tableau-de-bord');
        if (estSansDossier) {
          definirContexteApi({
            ...(jetonRecu ? { token: jetonRecu } : {}),
            companyId: null,
          });
        } else {
          definirContexteApi({
            ...(jetonRecu ? { token: jetonRecu } : {}),
            companyId: ws.activeCompanyId,
          });
        }
        if (typeof window !== 'undefined') {
          window.location.hash = construireHashNavigation(
            routeCible,
            estSansDossier ? null : ws.activeCompanyId
          );
        }
        const uidFinal = res.currentUserId || get().currentUserId;
        const { workspace: wsFinal, doitSauvegarder: doitSauvegarderLangue } =
          finaliserLangueApresAuthentification(ws, uidFinal, estSansDossier);
        const doitChangerMdpGoogle = Boolean(res.mustChangePassword);
        set({
          workspace: wsFinal,
          isAuthenticated: true,
          postLoginSplashActive: !doitChangerMdpGoogle,
          postLoginSyncCompleted: doitChangerMdpGoogle,
          splashStage: doitChangerMdpGoogle ? 'ready' : 'company',
          splashError: null,
          viewingPublicLanding: false,
          logoutModalOpen: false,
          currentUserId: uidFinal,
          currentUserAvatarDataUrl: res.currentUserAvatarDataUrl || '',
          currentUserGooglePictureUrl: res.currentUserGooglePictureUrl || '',
          currentUserName:
            res.currentUserName || res.name || parametres.fullName || get().currentUserName,
          currentUserRole:
            res.currentUserRole ||
            (estUtilisateurSansDossier ? 'Propriétaire' : get().currentUserRole),
          isSuperuser,
          isStaff,
          platformRole,
          require2faSetup: Boolean(res.require2faSetup),
          attachedCompaniesCount,
          mustChangePassword: doitChangerMdpGoogle,
          pendingInvitations: res.pendingInvitations || [],
          activeRoute: routeCible,
          activeSubTab: null,
          ...(res.mode === 'created' && !attentePaiement ? { onboardingOpen: true } : {}),
        });
        if (!doitChangerMdpGoogle) {
          const tachesSyncGoogle: Promise<unknown>[] = [];
          if (doitSauvegarderLangue && !estSansDossier) {
            tachesSyncGoogle.push(serviceDonnees.sauvegarderVersApi(wsFinal));
          }
          if (estSuperuserSansDossier) {
            tachesSyncGoogle.push(get().chargerApercuPlateformeAdmin());
          } else if (!estUtilisateurSansDossier) {
            tachesSyncGoogle.push(get().rafraichirMonAbonnement());
          }
          tachesSyncGoogle.push(get().rafraichirMesInvitations());
          void Promise.allSettled(tachesSyncGoogle).then(() => {
            set({ splashStage: 'indicators' });
            queueMicrotask(() => {
              set({ postLoginSyncCompleted: true, splashStage: 'ready' });
            });
          });
        }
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
            : estUtilisateurSansDossier
              ? 'Adresse Google vérifiée. Créez votre première entreprise pour démarrer.'
              : attentePaiement
                ? notifDict.finalisezPaiementPro
                : traduire('notifications.dossierActifGoogle', {
                    nom: comp?.settings.name || 'ClairLivre',
                    rappel: rappelTel,
                  }),
          variant: attentePaiement || estUtilisateurSansDossier ? 'info' : 'succes',
        });
        return {
          ok: true,
          status: res.status === 'onboarding_required' ? 'onboarding_required' : 'authenticated',
          mode: res.mode,
          nextRoute: routeCible,
          requiresPayment: attentePaiement,
          email: res.email,
          name: res.name,
          googleSub: res.googleSub,
          googleIdToken: res.googleIdToken,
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
      if (promesseRafraichirAbonnementEnCours) {
        return promesseRafraichirAbonnementEnCours;
      }
      const promesse = (async () => {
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
        } finally {
          promesseRafraichirAbonnementEnCours = null;
        }
        return null;
      })();
      promesseRafraichirAbonnementEnCours = promesse;
      return promesse;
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

    preparerSessionPasserelleAction: async (parametres) => {
      try {
        const res = await clientApi.preparerSessionPasserelleAbonnement({
          ...parametres,
          companyId: get().workspace.activeCompanyId || undefined,
        });
        if (!res.ok) {
          return {
            ok: false,
            configured: res.configured,
            gateway: res.gateway,
            error: res.error,
          };
        }
        return res;
      } catch {
        return { ok: false, error: obtenirDictionnaire().notifications.erreurReseau };
      }
    },

    capturerPaiementPayPalAction: async (parametres) => {
      try {
        const res = await clientApi.capturerPaiementPayPalAbonnement({
          ...parametres,
          companyId: get().workspace.activeCompanyId || undefined,
        });
        if (!res.ok) {
          get().afficherNotification({
            title: obtenirDictionnaire().notifications.confirmRefusee,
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
        const notifDict = obtenirDictionnaire().notifications;
        get().afficherNotification({
          title: notifDict.paiementConfirmePro,
          description: notifDict.toutesFonctionsProActives,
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
        if (get().isSuperuser || Boolean(get().platformRole)) {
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
          const { snapshot } = migrerInstantaneEspace(res.workspace, {
            ajouterComptesParDefautManquants: false,
          });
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
          const { snapshot } = migrerInstantaneEspace(res.workspace, {
            ajouterComptesParDefautManquants: false,
          });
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
          const { snapshot } = migrerInstantaneEspace(res.workspace, {
            ajouterComptesParDefautManquants: false,
          });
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

    chargerApercuPlateformeAdmin: async (period) => {
      if (get().mustChangePassword) return null;
      const periodeCible = period ?? dernierePeriodeAnalytiquePlateforme;
      dernierePeriodeAnalytiquePlateforme = periodeCible;
      set({ platformAdminLoading: true });
      try {
        const res = await clientApi.obtenirApercuPlateformeAdmin(periodeCible);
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

    gererProprietaireEntreprisePlateforme: async (companyId, payload) => {
      try {
        const res = await clientApi.gererProprietaireEntreprisePlateformeAdmin(companyId, payload);
        if (!res.ok) {
          get().afficherNotification({
            title: 'Action propriétaire refusée',
            description: res.error,
            variant: 'erreur',
          });
          return { ok: false, error: res.error };
        }
        await get().chargerApercuPlateformeAdmin();
        get().afficherNotification({
          title: payload.action === 'invite' ? 'Invitation propriétaire envoyée' : 'Propriété transférée',
          description: res.inviteCode ? `Code : ${res.inviteCode}` : res.company?.ownerEmail || undefined,
          variant: 'succes',
        });
        return { ok: true, inviteCode: res.inviteCode };
      } catch {
        return { ok: false, error: obtenirDictionnaire().notifications.erreurReseau };
      }
    },

    relancerEntreprisePlateforme: async (companyId, payload) => {
      try {
        const res = await clientApi.relancerEntreprisePlateformeAdmin(companyId, payload);
        if (!res.ok) {
          get().afficherNotification({
            title: 'Relance impossible',
            description: res.error,
            variant: 'erreur',
          });
          return { ok: false, error: res.error };
        }
        await get().chargerApercuPlateformeAdmin();
        get().afficherNotification({
          title: 'Relance par e-mail envoyée',
          description: `${res.emailsSent || 1} destinataire(s) notifié(s).`,
          variant: 'succes',
        });
        return { ok: true, emailsSent: res.emailsSent };
      } catch {
        return { ok: false, error: obtenirDictionnaire().notifications.erreurReseau };
      }
    },

    actionsGroupeesEntreprisesPlateforme: async (payload) => {
      try {
        const res = await clientApi.actionsGroupeesEntreprisesPlateformeAdmin(payload);
        if (!res.ok) {
          get().afficherNotification({
            title: 'Action groupée refusée',
            description: res.error,
            variant: 'erreur',
          });
          return { ok: false, error: res.error };
        }
        await get().chargerApercuPlateformeAdmin();
        get().afficherNotification({
          title: 'Action groupée exécutée',
          description: `${res.processedCount || 0} entreprise(s) traitée(s).`,
          variant: 'succes',
        });
        return { ok: true, processedCount: res.processedCount, emailsSent: res.emailsSent };
      } catch {
        return { ok: false, error: obtenirDictionnaire().notifications.erreurReseau };
      }
    },

    exporterCsvEntreprisesPlateforme: async () => {
      const res = await clientApi.telechargerCsvEntreprisesPlateformeAdmin();
      if (!res.ok) {
        get().afficherNotification({
          title: 'Export CSV refusé',
          description: res.error,
          variant: 'erreur',
        });
        return { ok: false, error: res.error };
      }
      get().afficherNotification({
        title: 'Export CSV téléchargé',
        description: 'Métadonnées SaaS exportées (aucune écriture comptable incluse).',
        variant: 'succes',
      });
      return { ok: true };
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

    deconnecterUtilisateurPlateforme: async (userId, reason) => {
      try {
        const res = await clientApi.deconnecterUtilisateurPlateformeAdmin(userId, reason);
        if (!res.ok) {
          get().afficherNotification({
            title: 'Déconnexion forcée refusée',
            description: res.error,
            variant: 'erreur',
          });
          return { ok: false, error: res.error };
        }
        await get().chargerApercuPlateformeAdmin();
        get().afficherNotification({
          title: 'Sessions révoquées',
          description: `${res.revokedSessions || 0} session(s) active(s) fermée(s).`,
          variant: 'info',
        });
        return { ok: true, revokedSessions: res.revokedSessions };
      } catch {
        return { ok: false, error: obtenirDictionnaire().notifications.erreurReseau };
      }
    },

    creerCouponPlateforme: async (payload) => {
      try {
        const res = await clientApi.creerCouponPlateformeAdmin(payload);
        if (!res.ok) {
          get().afficherNotification({ title: 'Création coupon refusée', description: res.error, variant: 'erreur' });
          return { ok: false, error: res.error };
        }
        await get().chargerApercuPlateformeAdmin();
        get().afficherNotification({ title: 'Code promo créé', description: payload.code, variant: 'succes' });
        return { ok: true };
      } catch {
        return { ok: false, error: obtenirDictionnaire().notifications.erreurReseau };
      }
    },

    majCouponPlateforme: async (couponId, payload) => {
      try {
        const res = await clientApi.majCouponPlateformeAdmin(couponId, payload);
        if (!res.ok) {
          get().afficherNotification({ title: 'Mise à jour coupon refusée', description: res.error, variant: 'erreur' });
          return { ok: false, error: res.error };
        }
        await get().chargerApercuPlateformeAdmin();
        get().afficherNotification({ title: 'Coupon mis à jour', variant: 'succes' });
        return { ok: true };
      } catch {
        return { ok: false, error: obtenirDictionnaire().notifications.erreurReseau };
      }
    },

    supprimerCouponPlateforme: async (couponId) => {
      try {
        const res = await clientApi.supprimerCouponPlateformeAdmin(couponId);
        if (!res.ok) {
          get().afficherNotification({ title: 'Suppression refusée', description: res.error, variant: 'erreur' });
          return { ok: false, error: res.error };
        }
        await get().chargerApercuPlateformeAdmin();
        get().afficherNotification({ title: 'Code promo supprimé', variant: 'info' });
        return { ok: true };
      } catch {
        return { ok: false, error: obtenirDictionnaire().notifications.erreurReseau };
      }
    },

    enregistrerFeatureFlagPlateforme: async (payload) => {
      try {
        const res = await clientApi.enregistrerFeatureFlagPlateformeAdmin(payload);
        if (!res.ok) {
          get().afficherNotification({ title: 'Feature flag refusé', description: res.error, variant: 'erreur' });
          return { ok: false, error: res.error };
        }
        await get().chargerApercuPlateformeAdmin();
        get().afficherNotification({ title: 'Feature flag enregistré', description: payload.name, variant: 'succes' });
        return { ok: true };
      } catch {
        return { ok: false, error: obtenirDictionnaire().notifications.erreurReseau };
      }
    },

    creerTicketPlateforme: async (payload) => {
      try {
        const res = await clientApi.creerTicketPlateformeAdmin(payload);
        if (!res.ok) {
          get().afficherNotification({ title: 'Création ticket refusée', description: res.error, variant: 'erreur' });
          return { ok: false, error: res.error };
        }
        await get().chargerApercuPlateformeAdmin();
        get().afficherNotification({ title: 'Ticket support créé', description: res.ticket?.reference || payload.subject, variant: 'succes' });
        return { ok: true };
      } catch {
        return { ok: false, error: obtenirDictionnaire().notifications.erreurReseau };
      }
    },

    majTicketPlateforme: async (payload) => {
      try {
        const res = await clientApi.majTicketPlateformeAdmin(payload);
        if (!res.ok) {
          get().afficherNotification({ title: 'Mise à jour ticket refusée', description: res.error, variant: 'erreur' });
          return { ok: false, error: res.error };
        }
        await get().chargerApercuPlateformeAdmin();
        get().afficherNotification({ title: 'Ticket mis à jour', variant: 'succes' });
        return { ok: true };
      } catch {
        return { ok: false, error: obtenirDictionnaire().notifications.erreurReseau };
      }
    },

    creerAnnoncePlateforme: async (payload) => {
      try {
        const res = await clientApi.creerAnnoncePlateformeAdmin(payload);
        if (!res.ok) {
          get().afficherNotification({ title: 'Publication annonce refusée', description: res.error, variant: 'erreur' });
          return { ok: false, error: res.error };
        }
        await get().chargerApercuPlateformeAdmin();
        get().afficherNotification({
          title: 'Annonce publiée',
          description: res.announcement?.emailsSentCount
            ? `${res.announcement.emailsSentCount} e-mail(s) envoyé(s) aux propriétaires.`
            : payload.title,
          variant: 'succes',
        });
        return { ok: true };
      } catch {
        return { ok: false, error: obtenirDictionnaire().notifications.erreurReseau };
      }
    },

    majAnnoncePlateforme: async (payload) => {
      try {
        const res = await clientApi.majAnnoncePlateformeAdmin(payload);
        if (!res.ok) {
          get().afficherNotification({ title: 'Mise à jour annonce refusée', description: res.error, variant: 'erreur' });
          return { ok: false, error: res.error };
        }
        await get().chargerApercuPlateformeAdmin();
        get().afficherNotification({ title: 'Annonce mise à jour', variant: 'succes' });
        return { ok: true };
      } catch {
        return { ok: false, error: obtenirDictionnaire().notifications.erreurReseau };
      }
    },

    creerDemandeRgpdPlateforme: async (payload) => {
      try {
        const res = await clientApi.creerDemandeRgpdPlateformeAdmin(payload);
        if (!res.ok) {
          get().afficherNotification({ title: 'Demande RGPD refusée', description: res.error, variant: 'erreur' });
          return { ok: false, error: res.error };
        }
        await get().chargerApercuPlateformeAdmin();
        get().afficherNotification({ title: 'Demande RGPD enregistrée', variant: 'succes' });
        return { ok: true };
      } catch {
        return { ok: false, error: obtenirDictionnaire().notifications.erreurReseau };
      }
    },

    majModeleEmailPlateforme: async (payload) => {
      try {
        const res = await clientApi.majModeleEmailPlateformeAdmin(payload);
        if (!res.ok) {
          get().afficherNotification({ title: 'Sauvegarde modèle refusée', description: res.error, variant: 'erreur' });
          return { ok: false, error: res.error };
        }
        await get().chargerApercuPlateformeAdmin();
        get().afficherNotification({ title: 'Modèle d’e-mail enregistré', variant: 'succes' });
        return { ok: true };
      } catch {
        return { ok: false, error: obtenirDictionnaire().notifications.erreurReseau };
      }
    },

    gererAccesSupportPlateforme: async (payload) => {
      try {
        const res = await clientApi.gererAccesSupportPlateformeAdmin(payload);
        if (!res.ok) {
          get().afficherNotification({ title: 'Accès exceptionnel refusé', description: res.error, variant: 'erreur' });
          return { ok: false, error: res.error };
        }
        await get().chargerApercuPlateformeAdmin();
        get().afficherNotification({
          title: payload.action === 'grant' ? 'Accès exceptionnel accordé' : 'Accès exceptionnel révoqué',
          variant: payload.action === 'grant' ? 'succes' : 'info',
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
          const suMaj = res.superuser;
          const uid = suMaj?.id || s.currentUserId;
          const avatarDansReponse = suMaj
            ? Object.prototype.hasOwnProperty.call(suMaj, 'avatarDataUrl')
            : false;
          const avatarModifie = Object.prototype.hasOwnProperty.call(payload, 'avatarDataUrl');
          const resoudreAvatarOverview = (courant?: string) =>
            avatarDansReponse
              ? suMaj?.avatarDataUrl || ''
              : avatarModifie
                ? payload.avatarDataUrl || ''
                : courant || '';

          const nextOverview = s.platformAdminOverview
            ? {
                ...s.platformAdminOverview,
                users: s.platformAdminOverview.users.map((u) =>
                  u.id === uid
                    ? {
                        ...u,
                        ...(suMaj?.name ? { fullName: suMaj.name } : {}),
                        avatarDataUrl: resoudreAvatarOverview(u.avatarDataUrl),
                      }
                    : u
                ),
              }
            : s.platformAdminOverview;

          if (res.workspace) {
            return {
              workspace: res.workspace,
              platformAdminOverview: nextOverview,
              currentUserAvatarDataUrl: resoudreAvatarOverview(s.currentUserAvatarDataUrl),
              ...(suMaj?.name ? { currentUserName: suMaj.name } : {}),
            };
          }
          if (!suMaj) {
            return nextOverview !== s.platformAdminOverview
              ? { platformAdminOverview: nextOverview }
              : {};
          }
          const listeActuelle = s.workspace.platformSuperusers || [];
          const existe = listeActuelle.some((u) => u.id === suMaj.id);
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
            platformAdminOverview: nextOverview,
            currentUserAvatarDataUrl: resoudreAvatarOverview(s.currentUserAvatarDataUrl),
            ...(suMaj.name ? { currentUserName: suMaj.name } : {}),
          };
        });
        if (get().platformAdminOverview) {
          void get().chargerApercuPlateformeAdmin();
        }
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
        currentUserAvatarDataUrl: '',
        currentUserGooglePictureUrl: '',
        currentUserRole: 'Employé',
        undoSnapshot: null,
        isAuthenticated: false,
        postLoginSplashActive: false,
        postLoginSyncCompleted: false,
        splashStage: 'ready',
        splashError: null,
        viewingPublicLanding: false,
        logoutModalOpen: false,
        pendingPhoneChallenge: null,
        searchOpen: false,
        assistantOpen: false,
        quickModal: null,
        isSuperuser: false,
        isStaff: false,
        platformRole: '',
        require2faSetup: false,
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
      if (notification.variant === 'succes' && jetonModificationActive) {
        notificationsSuccesEnAttente.get(jetonModificationActive)?.push(notification);
        return;
      }
      ajouterNotification(notification);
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
        const routeCible = res.nextRoute || 'tableau-de-bord';
        definirContexteApi({ companyId: res.companyId });
        if (typeof window !== 'undefined') {
          window.location.hash = construireHashNavigation(routeCible, res.companyId);
        }
        const compCreee = res.workspace.companies[res.companyId];
        const membreActuel = compCreee?.users.find((u) => u.id === get().currentUserId);
        synchroniserContexteRegional(res.workspace, get().currentUserId, true);
        set((s) => ({
          workspace: res.workspace!,
          viewingPublicLanding: false,
          activeRoute: routeCible,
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
      const etatActuel = get();
      const precedent = etatActuel.workspace;
      const active = precedent.companies[precedent.activeCompanyId];
      if (!active) return;

      if (!etatActuel.isAuthenticated) {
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
        return;
      }

      const companyId = active.settings.id || precedent.activeCompanyId;
      const entrepriseMaj = {
        ...active,
        settings: { ...active.settings, ...partiel },
      };
      const espaceOptimiste: InstantaneEspace = {
        ...precedent,
        companies: {
          ...precedent.companies,
          [precedent.activeCompanyId]: entrepriseMaj,
        },
      };
      set({ workspace: espaceOptimiste });
      synchroniserContexteRegional(
        espaceOptimiste,
        etatActuel.currentUserId,
        Boolean(partiel.language)
      );

      void clientApi.majEntrepriseServeur(companyId, partiel).then((res) => {
        if (!res.ok) {
          if (get().workspace === espaceOptimiste) {
            set({ workspace: precedent });
            synchroniserContexteRegional(precedent, get().currentUserId, Boolean(partiel.language));
          }
          get().afficherNotification({
            title: obtenirDictionnaire().notifications.enregistrementRefuse,
            description: res.error,
            variant: 'erreur',
          });
          return;
        }
        if (get().platformAdminOverview) {
          void get().chargerApercuPlateformeAdmin();
        }
        void get().initialiserDepuisApi();
        get().afficherNotification({
          title: obtenirDictionnaire().notifications.parametresEntEnregistres,
          variant: 'succes',
        });
      });
    },

    enregistrerPreferencesOperationnelles: async (parametres) => {
      const notifDict = obtenirDictionnaire().notifications;
      const res = await clientApi.enregistrerPreferencesOperationnellesServeur(parametres);
      if (!res.ok) {
        const msg = res.error || notifDict.erreurGenerique;
        get().afficherNotification({
          title: notifDict.enregistrementRefuse,
          description: msg,
          variant: 'erreur',
        });
        return { ok: false, error: msg };
      }
      await get().initialiserDepuisApi();
      get().afficherNotification({
        title: notifDict.parametresEntEnregistres,
        variant: 'succes',
      });
      return { ok: true };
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
      const deviseParDefautModifiee = partiel.defaultCurrency !== undefined;
      const synchroniserDevisePlans = (plans?: PlanAbonnement[]) =>
        plans?.map((plan) => ({ ...plan, currency: maj.defaultCurrency }));
      const suivant: InstantaneEspace = {
        ...ws,
        platform: maj,
        ...(deviseParDefautModifiee ? { plans: synchroniserDevisePlans(ws.plans) } : {}),
      };
      const apercuPrecedent = get().platformAdminOverview;
      const abonnementPrecedent = get().subscriptionSummary;
      set({
        workspace: suivant,
        ...(apercuPrecedent
          ? {
              platformAdminOverview: {
                ...apercuPrecedent,
                platform: maj,
                ...(deviseParDefautModifiee
                  ? { plans: synchroniserDevisePlans(apercuPrecedent.plans) || [] }
                  : {}),
              },
            }
          : {}),
        ...(deviseParDefautModifiee && abonnementPrecedent?.plans
          ? {
              subscriptionSummary: {
                ...abonnementPrecedent,
                plans: abonnementPrecedent.plans.map((plan) => ({
                  ...plan,
                  currency: maj.defaultCurrency,
                })),
              },
            }
          : {}),
      });
      void clientApi.mettreAJourPlateforme(partiel).then((serveur) => {
        if (!serveur) {
          if (get().workspace === suivant) {
            set({
              workspace: ws,
              platformAdminOverview: apercuPrecedent,
              subscriptionSummary: abonnementPrecedent,
            });
          }
          get().afficherNotification({
            title: obtenirDictionnaire().notifications.enregistrementRefuse,
            description: obtenirDictionnaire().notifications.impossibleContacterServeur,
            variant: 'erreur',
          });
          return;
        }
        const configServeur: ConfigPlateforme = { ...maj, ...serveur };
        set((s) => ({
          workspace: { ...s.workspace, platform: configServeur },
          ...(s.platformAdminOverview
            ? {
                platformAdminOverview: {
                  ...s.platformAdminOverview,
                  platform: configServeur,
                },
              }
            : {}),
        }));
        const activeComp = get().workspace.companies[get().workspace.activeCompanyId];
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
                configServeur.platformName,
                'Identité ou paramètres plateforme mis à jour'
              )
            ),
          }));
        }
        get().afficherNotification({
          title: obtenirDictionnaire().notifications.configPlateformeEnregistree,
          description: traduire('notifications.plateformeMajApi', { nom: configServeur.platformName }),
          variant: 'succes',
        });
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
      const apercuPrecedent = get().platformAdminOverview;
      set({
        workspace: suivant,
        ...(apercuPrecedent ? { platformAdminOverview: { ...apercuPrecedent, platform: maj } } : {}),
      });
      void clientApi.mettreAJourPlateforme(CONFIG_PLATEFORME_DEFAUT).then((serveur) => {
        if (!serveur) {
          if (get().workspace === suivant) {
            set({
              workspace: ws,
              platformAdminOverview: apercuPrecedent,
            });
          }
          get().afficherNotification({
            title: obtenirDictionnaire().notifications.enregistrementRefuse,
            description: obtenirDictionnaire().notifications.impossibleContacterServeur,
            variant: 'erreur',
          });
          return;
        }
        const configServeur: ConfigPlateforme = { ...maj, ...serveur };
        const wsFinal: InstantaneEspace = { ...get().workspace, platform: configServeur };
        set((s) => ({
          workspace: wsFinal,
          ...(s.platformAdminOverview
            ? {
                platformAdminOverview: {
                  ...s.platformAdminOverview,
                  platform: configServeur,
                },
              }
            : {}),
        }));
        if (!(get().isSuperuser && get().attachedCompaniesCount === 0)) {
          void serviceDonnees.sauvegarderVersApi(wsFinal);
        }
        get().afficherNotification({
          title: obtenirDictionnaire().notifications.parametresPlateformeRetablis,
          variant: 'info',
        });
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
