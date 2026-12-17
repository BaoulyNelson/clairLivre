// ============================================================================
// ACTIONS AUTOMATISATION, ÉTALEMENTS, DOCUMENTS & ESPACE DE TRAVAIL
// ============================================================================

import {
  avancerDateRecurrente,
  comptabiliserEcheanceEtalement,
} from '../../moteur/moteurAvance';
import {
  ajouterEcritureScellee,
  ajouterJournalAuditScelle,
  identifiantSuivantMoteur,
} from '../../moteur/moteurComptable';
import { clientApi } from '../../services/clientApi';
import {
  verifierAccesFonctionnalite,
  verifierLimiteUtilisateurs,
} from '../../services/serviceAbonnement';
import { enregistrerPreferenceLangue, obtenirDictionnaire, traduire } from '../../traductions';
import type {
  DocumentAchat,
  DocumentVente,
  InvitationUtilisateur,
  LigneEcriture,
  TacheInterne,
  VueRapportEnregistree,
} from '../../types/comptabilite';
import type { ContexteActionsMagasin, EtatMagasinApplication } from '../typesMagasin';

type ActionsAutomatisationEtEspace = Pick<
  EtatMagasinApplication,
  | 'ajouterPieceJointe'
  | 'basculerIntegration'
  | 'configurerIntegration'
  | 'testerIntegration'
  | 'basculerChecklistComptable'
  | 'ajouterCommentaireComptable'
  | 'resoudreCommentaireComptable'
  | 'enregistrerCompteUtilisateur'
  | 'mettreAJourProfilUtilisateur'
  | 'creerInvitationUtilisateur'
  | 'creerInvitationsLot'
  | 'renvoyerInvitationUtilisateur'
  | 'revoquerInvitationUtilisateur'
  | 'enregistrerSuccursale'
  | 'enregistrerEntrepot'
  | 'enregistrerCentreCout'
  | 'enregistrerChampPersonnalise'
  | 'enregistrerModeleRecurrent'
  | 'basculerStatutModeleRecurrent'
  | 'executerModeleRecurrentMaintenant'
  | 'executerTousModelesRecurrentsEchus'
  | 'enregistrerRegleAutomatisation'
  | 'basculerRegleAutomatisation'
  | 'creerCalendrierEtalement'
  | 'comptabiliserTrancheEtalement'
  | 'enregistrerVueRapport'
  | 'supprimerVueRapport'
  | 'enregistrerTacheInterne'
  | 'basculerStatutTacheInterne'
  | 'supprimerTacheInterne'
>;

export function creerActionsAutomatisationEtEspace(
  ctx: ContexteActionsMagasin
): ActionsAutomatisationEtEspace {
  return {
    ajouterPieceJointe: async (piece, fichier) => {
      const etat = ctx.lireEtat();
      if (!piece.uploadedBy.trim()) {
        const message = obtenirDictionnaire().erreurs.champObligatoire;
        etat.afficherNotification({
          title: obtenirDictionnaire().notifications.enregistrementRefuse,
          description: message,
          variant: 'erreur',
        });
        return { ok: false, error: message };
      }

      const resultat = await clientApi.televerserPieceJointeServeur(fichier, piece);
      if (!resultat.ok) {
        const message = resultat.error || obtenirDictionnaire().notifications.erreurGenerique;
        etat.afficherNotification({
          title: obtenirDictionnaire().notifications.enregistrementRefuse,
          description: message,
          variant: 'erreur',
        });
        return { ok: false, error: message };
      }
      await etat.initialiserDepuisApi();

      if (!resultat.id) {
        const message = "Le serveur n'a pas retourné l'identifiant de la pièce jointe.";
        etat.afficherNotification({
          title: obtenirDictionnaire().notifications.enregistrementRefuse,
          description: message,
          variant: 'erreur',
        });
        return { ok: false, error: message };
      }

      etat.afficherNotification({
        title: traduire('notifications.pieceJointeAjoutee', { nom: piece.fileName }),
        variant: 'succes',
      });
      return { ok: true, id: resultat.id };
    },

    basculerIntegration: (id) => {
      const notifDict = obtenirDictionnaire().notifications;
      ctx.modifierEntrepriseActive((c) => ({
        ...c,
        integrations: c.integrations.map((intg) =>
          intg.id === id
            ? {
                ...intg,
                status: intg.status === 'connectée' ? 'déconnectée' : 'connectée',
                lastSyncAt: new Date().toISOString(),
                syncLogs: [
                  {
                    date: new Date().toISOString(),
                    message:
                      intg.status === 'connectée'
                        ? notifDict.integrationDeconnecteeSim
                        : notifDict.integrationConnecteeSim,
                    status: 'info',
                  },
                  ...intg.syncLogs,
                ],
              }
            : intg
        ),
      }));
      ctx.lireEtat().afficherNotification({
        title: notifDict.etatIntegrationMaj,
        variant: 'info',
      });
    },

    configurerIntegration: async (parametres) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const res = await clientApi.configurerIntegrationServeur({
        companyId: entreprise.settings.id,
        ...parametres,
      });
      if (!res.ok || !res.integration) {
        const error = res.error || "Impossible d'enregistrer la configuration.";
        etat.afficherNotification({ title: 'Configuration refusée', description: error, variant: 'erreur' });
        return { ok: false, error };
      }
      const maj = res.integration;
      ctx.ecrireEtat((s) => {
        const comp = s.workspace.companies[s.workspace.activeCompanyId];
        if (!comp) return {};
        return {
          workspace: {
            ...s.workspace,
            companies: {
              ...s.workspace.companies,
              [s.workspace.activeCompanyId]: {
                ...comp,
                integrations: (comp.integrations || []).map((i) => (i.id === maj.id ? maj : i)),
              },
            },
          },
        };
      });
      etat.afficherNotification({
        title: obtenirDictionnaire().notifications.etatIntegrationMaj,
        description: maj.syncLogs?.[0]?.message,
        variant: 'succes',
      });
      return { ok: true, integration: maj };
    },

    testerIntegration: async (integrationId) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const res = await clientApi.testerIntegrationServeur({
        companyId: entreprise.settings.id,
        integrationId,
      });
      if (res.integration) {
        const maj = res.integration;
        ctx.ecrireEtat((s) => {
          const comp = s.workspace.companies[s.workspace.activeCompanyId];
          if (!comp) return {};
          return {
            workspace: {
              ...s.workspace,
              companies: {
                ...s.workspace.companies,
                [s.workspace.activeCompanyId]: {
                  ...comp,
                  integrations: (comp.integrations || []).map((i) => (i.id === maj.id ? maj : i)),
                },
              },
            },
          };
        });
      }
      if (!res.ok) {
        const error = res.error || 'Échec du test de connexion.';
        etat.afficherNotification({ title: 'Test échoué', description: error, variant: 'erreur' });
        return { ok: false, error };
      }
      etat.afficherNotification({
        title: res.simulated ? 'Test simulé localement' : 'Connexion vérifiée',
        description: res.message,
        variant: res.simulated ? 'info' : 'succes',
      });
      return { ok: true, simulated: res.simulated, message: res.message };
    },

    basculerChecklistComptable: (id) => {
      ctx.modifierEntrepriseActive((c) => ({
        ...c,
        accountantChecklist: c.accountantChecklist.map((item) =>
          item.id === id ? { ...item, isCompleted: !item.isCompleted } : item
        ),
      }));
    },

    ajouterCommentaireComptable: (commentaire) => {
      void ctx
        .modifierEntrepriseActive((c) => ({
          ...c,
          accountantComments: [
            {
              ...commentaire,
              id: identifiantSuivantMoteur('acm'),
              createdAt: new Date().toISOString(),
              isResolved: false,
            },
            ...c.accountantComments,
          ],
        }))
        .then((res) => {
          if (res.ok) {
            ctx.lireEtat().afficherNotification({
              title: obtenirDictionnaire().notifications.commentaireComptableAjoute,
              variant: 'succes',
            });
          }
        });
    },

    resoudreCommentaireComptable: (id) => {
      ctx.modifierEntrepriseActive((c) => ({
        ...c,
        accountantComments: c.accountantComments.map((cm) =>
          cm.id === id ? { ...cm, isResolved: !cm.isResolved } : cm
        ),
      }));
    },

    enregistrerCompteUtilisateur: (utilisateur) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const existeAvant = entreprise.users.some((u) => u.id === utilisateur.id);
      if (!existeAvant && utilisateur.isActive) {
        const controle = verifierLimiteUtilisateurs(entreprise, etat.workspace.plans);
        if (!controle.allowed) {
          etat.afficherNotification({
            title: obtenirDictionnaire().notifications.limiteUtilisateursAtteinte,
            description: controle.reason,
            variant: 'erreur',
          });
          return;
        }
      }
      ctx.modifierEntrepriseActive((c) => {
        const existe = c.users.some((u) => u.id === utilisateur.id);
        return {
          ...c,
          users: existe
            ? c.users.map((u) => (u.id === utilisateur.id ? utilisateur : u))
            : [...c.users, utilisateur],
          auditLogs: ajouterJournalAuditScelle(
            c.auditLogs,
            ctx.creerAudit(
              existe ? 'modification' : 'création',
              'Utilisateur',
              utilisateur.id,
              utilisateur.name,
              `Rôle : ${utilisateur.role}`
            )
          ),
        };
      });
      if (utilisateur.id === ctx.lireEtat().currentUserId) {
        ctx.ecrireEtat({
          currentUserName: utilisateur.name,
          currentUserRole: utilisateur.role,
        });
      }
      ctx.lireEtat().afficherNotification({
        title: traduire('notifications.utilisateurEnregistre', { nom: utilisateur.name }),
        variant: 'succes',
      });
    },

    mettreAJourProfilUtilisateur: (utilisateurId, modifs) => {
      const etatInitial = ctx.lireEtat();
      const estSoi = utilisateurId === etatInitial.currentUserId;
      const wsPrecedent = etatInitial.workspace;

      const appliquerModifsUtilisateur = (u: any) => {
        const telephoneModifie =
          ('phoneE164' in modifs && modifs.phoneE164 !== u.phoneE164) ||
          ('phone' in modifs && modifs.phone !== u.phone);
        const reinitialiserVerif = telephoneModifie && modifs.phoneVerified !== true;
        return {
          ...u,
          ...modifs,
          ...(reinitialiserVerif ? { phoneVerified: false, phoneVerifiedAt: undefined } : {}),
        };
      };

      if (estSoi) {
        let nomMisAJour = modifs.name || '';
        const nextCompanies: typeof wsPrecedent.companies = { ...wsPrecedent.companies };
        for (const [cid, comp] of Object.entries(wsPrecedent.companies || {})) {
          if (!comp || !Array.isArray(comp.users)) continue;
          const existe = comp.users.some((u) => u.id === utilisateurId);
          if (!existe) continue;
          nextCompanies[cid] = {
            ...comp,
            users: comp.users.map((u) => {
              if (u.id !== utilisateurId) return u;
              const maj = appliquerModifsUtilisateur(u);
              nomMisAJour = maj.name;
              return maj;
            }),
          };
        }
        const nextSuperusers = (wsPrecedent.platformSuperusers || []).map((su) =>
          su.id === utilisateurId
            ? {
                ...su,
                ...(modifs.name ? { name: modifs.name } : {}),
                ...('jobTitle' in modifs ? { jobTitle: modifs.jobTitle } : {}),
                ...('bio' in modifs ? { bio: modifs.bio } : {}),
                ...('avatarDataUrl' in modifs ? { avatarDataUrl: modifs.avatarDataUrl } : {}),
              }
            : su
        );
        const nextUnattached = (wsPrecedent.unattachedUsers || []).map((uu) => {
          if (uu.id !== utilisateurId) return uu;
          const maj = appliquerModifsUtilisateur(uu);
          if (!nomMisAJour) nomMisAJour = maj.name;
          return maj;
        });

        const wsOptimiste = {
          ...wsPrecedent,
          companies: nextCompanies,
          ...(wsPrecedent.platformSuperusers ? { platformSuperusers: nextSuperusers } : {}),
          ...(wsPrecedent.unattachedUsers ? { unattachedUsers: nextUnattached } : {}),
        };
        ctx.ecrireEtat({
          workspace: wsOptimiste,
          ...(modifs.name ? { currentUserName: modifs.name } : {}),
        });
        if (modifs.preferredLanguage) {
          enregistrerPreferenceLangue(modifs.preferredLanguage, false);
        }

        const payloadApi: Parameters<typeof clientApi.majProfilUtilisateur>[0] = {
          ...(modifs.name !== undefined ? { name: modifs.name } : {}),
          ...(modifs.username !== undefined ? { username: modifs.username } : {}),
          ...(modifs.jobTitle !== undefined ? { jobTitle: modifs.jobTitle } : {}),
          ...(modifs.bio !== undefined ? { bio: modifs.bio } : {}),
          ...('avatarDataUrl' in modifs ? { avatarDataUrl: modifs.avatarDataUrl ?? '' } : {}),
          ...(modifs.phone !== undefined ? { phone: modifs.phone } : {}),
          ...(modifs.phoneE164 !== undefined ? { phoneE164: modifs.phoneE164 } : {}),
          ...(modifs.preferredLanguage !== undefined
            ? { preferredLanguage: modifs.preferredLanguage }
            : {}),
          ...('twoFactorEnabled' in modifs
            ? { twoFactorEnabled: modifs.twoFactorEnabled }
            : {}),
          ...(modifs.authProvider !== undefined ? { authProvider: modifs.authProvider } : {}),
          ...(modifs.googleEmail !== undefined ? { googleEmail: modifs.googleEmail } : {}),
        };

        void clientApi.majProfilUtilisateur(payloadApi).then((res) => {
          if (!res.ok) {
            if (ctx.lireEtat().workspace === wsOptimiste) {
              ctx.ecrireEtat({ workspace: wsPrecedent });
            }
            ctx.lireEtat().afficherNotification({
              title: 'Profil non enregistré',
              description: res.error,
              variant: 'erreur',
            });
            return;
          }
          const avatarServeur =
            typeof res.user?.avatarDataUrl === 'string'
              ? res.user.avatarDataUrl
              : typeof res.user?.avatar_data_url === 'string'
                ? res.user.avatar_data_url
                : undefined;
          const nomServeur =
            typeof res.user?.full_name === 'string'
              ? res.user.full_name
              : typeof res.user?.name === 'string'
                ? res.user.name
                : undefined;
          ctx.ecrireEtat({
            ...(res.workspace ? { workspace: res.workspace } : {}),
            ...(avatarServeur !== undefined ? { currentUserAvatarDataUrl: avatarServeur } : {}),
            ...(nomServeur ? { currentUserName: nomServeur } : {}),
          });
          if (ctx.lireEtat().platformAdminOverview) {
            void ctx.lireEtat().chargerApercuPlateformeAdmin();
          }
          if (nomMisAJour) {
            ctx.lireEtat().afficherNotification({
              title: obtenirDictionnaire().notifications.profilMisAJour,
              description: traduire('notifications.modifsPourNom', { nom: nomMisAJour }),
              variant: 'succes',
            });
          }
        });
        return;
      }

      let nomMisAJour = '';
      if (ctx.lireEtat().obtenirEntrepriseActive()) {
        ctx.modifierEntrepriseActive((c) => {
          const cible = c.users.find((u) => u.id === utilisateurId);
          if (!cible) return c;
          const maj = appliquerModifsUtilisateur(cible);
          nomMisAJour = maj.name;
          const detail =
            'passwordHash' in modifs && Object.keys(modifs).length === 1
              ? 'Mot de passe de connexion locale mis à jour'
              : 'avatarDataUrl' in modifs && Object.keys(modifs).length === 1
                ? modifs.avatarDataUrl
                  ? 'Photo de profil mise à jour'
                  : 'Photo de profil supprimée'
                : 'Profil utilisateur mis à jour';
          return {
            ...c,
            users: c.users.map((u) => (u.id === utilisateurId ? maj : u)),
            auditLogs: ajouterJournalAuditScelle(
              c.auditLogs,
              ctx.creerAudit('modification', 'Profil utilisateur', maj.id, maj.name, detail)
            ),
          };
        });
      } else {
        const wsActuel = ctx.lireEtat().workspace;
        const sansDossier = wsActuel.unattachedUsers || [];
        if (sansDossier.some((u) => u.id === utilisateurId)) {
          ctx.ecrireEtat({
            workspace: {
              ...wsActuel,
              unattachedUsers: sansDossier.map((u) => {
                if (u.id !== utilisateurId) return u;
                const maj = { ...u, ...modifs };
                nomMisAJour = maj.name;
                return maj;
              }),
            },
          });
        }
      }
      if (nomMisAJour) {
        ctx.lireEtat().afficherNotification({
          title: obtenirDictionnaire().notifications.profilMisAJour,
          description: traduire('notifications.modifsPourNom', { nom: nomMisAJour }),
          variant: 'succes',
        });
      }
    },

    creerInvitationUtilisateur: async ({ recipientName, email, role, customPermissions }) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const notifDict = obtenirDictionnaire().notifications;
      if (!etat.isAuthenticated) {
        const error = 'Authentification requise pour enregistrer une invitation.';
        etat.afficherNotification({
          title: notifDict.invitationInvalide,
          description: error,
          variant: 'erreur',
        });
        return { ok: false, error };
      }
      if (!etat.isSuperuser && !['Propriétaire', 'Administrateur'].includes(etat.currentUserRole)) {
        const error = 'Seuls les propriétaires et administrateurs peuvent inviter un collaborateur ou un cabinet.';
        etat.afficherNotification({
          title: notifDict.accesNonAutorise,
          description: error,
          variant: 'erreur',
        });
        return { ok: false, error };
      }
      const controleLimite = verifierLimiteUtilisateurs(entreprise, etat.workspace.plans);
      if (!controleLimite.allowed) {
        const error = controleLimite.reason || notifDict.limiteAtteinteForfaitActuel;
        etat.afficherNotification({
          title: notifDict.forfaitLimite1User,
          description: error,
          variant: 'erreur',
        });
        return { ok: false, error };
      }
      const emailNet = email.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailNet)) {
        const error = 'Veuillez saisir une adresse courriel valide.';
        etat.afficherNotification({
          title: notifDict.invitationInvalide,
          description: error,
          variant: 'erreur',
        });
        return { ok: false, error };
      }
      const nomNet =
        (recipientName || '').trim() ||
        emailNet
          .split('@')[0]
          .replace(/[._-]+/g, ' ')
          .trim()
          .replace(/\b\w/g, (c) => c.toUpperCase()) ||
        emailNet;

      const utilisateurExistant = entreprise.users.some(
        (u) => u.email.trim().toLowerCase() === emailNet && u.isActive
      );
      if (utilisateurExistant) {
        const error = traduire('notifications.membreDejaActif', { email: emailNet });
        etat.afficherNotification({
          title: notifDict.compteDejaMembre,
          description: error,
          variant: 'erreur',
        });
        return { ok: false, error };
      }

      const maintenant = new Date();
      const invitationEnAttente = (entreprise.invitations || []).some((inv) => {
        if (inv.email.trim().toLowerCase() !== emailNet || inv.status !== 'en_attente') return false;
        const expMs = Date.parse(inv.expiresAt);
        return Number.isNaN(expMs) || expMs > maintenant.getTime();
      });
      if (invitationEnAttente) {
        const error = traduire('notifications.invitationDejaAttente', { email: emailNet });
        etat.afficherNotification({
          title: notifDict.invitationDejaEmise,
          description: error,
          variant: 'erreur',
        });
        return { ok: false, error };
      }

      const expiration = new Date(maintenant.getTime() + 30 * 24 * 60 * 60 * 1000);
      const resServeur = await clientApi.creerInvitationServeur({
        email: emailNet,
        recipientName: nomNet,
        role,
        expiresAt: expiration.toISOString(),
        ...(customPermissions && customPermissions.length > 0 ? { customPermissions } : {}),
      });
      if (!resServeur.ok || !resServeur.invitation) {
        const error =
          resServeur.error ||
          "Impossible d'enregistrer l'invitation sur le serveur. Rien n'a été envoyé.";
        etat.afficherNotification({
          title: 'Invitation refusée',
          description: error,
          variant: 'erreur',
        });
        return { ok: false, error };
      }

      const invitationPersistee: InvitationUtilisateur = {
        ...resServeur.invitation,
        companyId: resServeur.invitation.companyId || entreprise.settings.id,
        companyName: resServeur.invitation.companyName || entreprise.settings.name,
        invitedByName: resServeur.invitation.invitedByName || etat.currentUserName,
      };

      // Mise à jour directe en mémoire : le serveur a déjà persisté l'invitation et son entrée d'audit.
      ctx.ecrireEtat((s) => {
        const comp = s.workspace.companies[s.workspace.activeCompanyId];
        if (!comp) return {};
        const dejaPresente = (comp.invitations || []).some((i) => i.id === invitationPersistee.id);
        return {
          workspace: {
            ...s.workspace,
            companies: {
              ...s.workspace.companies,
              [s.workspace.activeCompanyId]: {
                ...comp,
                invitations: dejaPresente
                  ? (comp.invitations || []).map((i) =>
                      i.id === invitationPersistee.id ? invitationPersistee : i
                    )
                  : [invitationPersistee, ...(comp.invitations || [])],
                auditLogs: ajouterJournalAuditScelle(
                  comp.auditLogs,
                  ctx.creerAudit(
                    'création',
                    'Invitation collaborateur',
                    invitationPersistee.id,
                    invitationPersistee.code,
                    `${invitationPersistee.recipientName} (${invitationPersistee.email}) · Rôle : ${invitationPersistee.role}`
                  )
                ),
              },
            },
          },
        };
      });

      const description = resServeur.emailSent
        ? `Invitation enregistrée et courriel envoyé à ${invitationPersistee.email} (${invitationPersistee.role}).`
        : `${traduire('notifications.invitationCreeeDesc', {
            nom: invitationPersistee.recipientName,
            entreprise: entreprise.settings.name,
          })} Partagez le code ${invitationPersistee.code} si aucun serveur SMTP n'est configuré.`;

      etat.afficherNotification({
        title: traduire('notifications.invitationCreee', { code: invitationPersistee.code }),
        description,
        variant: 'succes',
      });
      return { ok: true, invitation: invitationPersistee, emailSent: resServeur.emailSent };
    },

    creerInvitationsLot: async ({ items, defaultRole, defaultCustomPermissions }) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const notifDict = obtenirDictionnaire().notifications;
      if (!etat.isAuthenticated) {
        const error = 'Authentification requise pour enregistrer des invitations.';
        etat.afficherNotification({
          title: notifDict.invitationInvalide,
          description: error,
          variant: 'erreur',
        });
        return { ok: false, created: [], rejected: [], error };
      }
      if (!etat.isSuperuser && !['Propriétaire', 'Administrateur'].includes(etat.currentUserRole)) {
        const error = 'Seuls les propriétaires et administrateurs peuvent inviter en masse.';
        etat.afficherNotification({
          title: notifDict.accesNonAutorise,
          description: error,
          variant: 'erreur',
        });
        return { ok: false, created: [], rejected: [], error };
      }

      const resServeur = await clientApi.creerInvitationsLotServeur({
        items,
        defaultRole,
        defaultCustomPermissions,
        expiresInDays: 30,
      });

      if (resServeur.created.length > 0) {
        const creeesEnrichies: InvitationUtilisateur[] = resServeur.created.map((inv) => ({
          ...inv,
          companyId: inv.companyId || entreprise.settings.id,
          companyName: inv.companyName || entreprise.settings.name,
          invitedByName: inv.invitedByName || etat.currentUserName,
        }));
        ctx.ecrireEtat((s) => {
          const comp = s.workspace.companies[s.workspace.activeCompanyId];
          if (!comp) return {};
          const idsExistant = new Set((comp.invitations || []).map((i) => i.id));
          const nouvelles = creeesEnrichies.filter((i) => !idsExistant.has(i.id));
          return {
            workspace: {
              ...s.workspace,
              companies: {
                ...s.workspace.companies,
                [s.workspace.activeCompanyId]: {
                  ...comp,
                  invitations: [...nouvelles, ...(comp.invitations || [])],
                  auditLogs: ajouterJournalAuditScelle(
                    comp.auditLogs,
                    ctx.creerAudit(
                      'création',
                      'Invitation collaborateur (lot)',
                      nouvelles[0]?.id || 'lot',
                      `${nouvelles.length} invitation(s)`,
                      `${nouvelles.length} invitation(s) émise(s) · Rôle : ${defaultRole}`
                    )
                  ),
                },
              },
            },
          };
        });
        etat.afficherNotification({
          title: traduire('utilisateursPage.resultatLotResume', {
            created: resServeur.created.length,
            rejected: resServeur.rejected.length,
          }),
          variant: 'succes',
        });
      } else {
        etat.afficherNotification({
          title: notifDict.invitationInvalide,
          description: resServeur.error || "Aucune invitation n'a pu être créée.",
          variant: 'erreur',
        });
      }

      return resServeur;
    },

    renvoyerInvitationUtilisateur: async (invitationId) => {
      const etat = ctx.lireEtat();
      if (!etat.isAuthenticated) {
        const error = 'Authentification requise pour renvoyer une invitation.';
        etat.afficherNotification({ title: 'Action impossible', description: error, variant: 'erreur' });
        return { ok: false, error };
      }
      const resServeur = await clientApi.renvoyerInvitationServeur(invitationId);
      if (!resServeur.ok || !resServeur.invitation) {
        const error = resServeur.error || "Impossible de renvoyer l'invitation.";
        etat.afficherNotification({
          title: 'Renvoi refusé',
          description: error,
          variant: 'erreur',
        });
        return { ok: false, error };
      }
      const invMaj = resServeur.invitation;
      ctx.ecrireEtat((s) => {
        const comp = s.workspace.companies[s.workspace.activeCompanyId];
        if (!comp) return {};
        return {
          workspace: {
            ...s.workspace,
            companies: {
              ...s.workspace.companies,
              [s.workspace.activeCompanyId]: {
                ...comp,
                invitations: (comp.invitations || []).map((inv) =>
                  inv.id === invMaj.id ? { ...inv, ...invMaj } : inv
                ),
                auditLogs: ajouterJournalAuditScelle(
                  comp.auditLogs,
                  ctx.creerAudit(
                    'modification',
                    'Invitation collaborateur',
                    invMaj.id,
                    invMaj.code,
                    `Invitation renvoyée à ${invMaj.email}`
                  )
                ),
              },
            },
          },
        };
      });
      etat.afficherNotification({
        title: traduire('utilisateursPage.invRenvoiOk', { code: invMaj.code }),
        variant: 'succes',
      });
      return { ok: true, invitation: invMaj };
    },

    revoquerInvitationUtilisateur: async (invitationId) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const cible = (entreprise.invitations || []).find((i) => i.id === invitationId);
      if (!cible || cible.status !== 'en_attente') {
        return { ok: false, error: 'Invitation introuvable ou déjà traitée.' };
      }
      if (!etat.isAuthenticated) {
        const error = 'Authentification requise pour révoquer une invitation.';
        etat.afficherNotification({ title: 'Action impossible', description: error, variant: 'erreur' });
        return { ok: false, error };
      }

      const resServeur = await clientApi.revoquerInvitationServeur(invitationId);
      if (!resServeur.ok) {
        const error = resServeur.error || "Impossible de révoquer l'invitation sur le serveur.";
        etat.afficherNotification({
          title: 'Révocation refusée',
          description: error,
          variant: 'erreur',
        });
        return { ok: false, error };
      }

      ctx.ecrireEtat((s) => {
        const comp = s.workspace.companies[s.workspace.activeCompanyId];
        if (!comp) return {};
        return {
          workspace: {
            ...s.workspace,
            companies: {
              ...s.workspace.companies,
              [s.workspace.activeCompanyId]: {
                ...comp,
                invitations: (comp.invitations || []).map((inv) =>
                  inv.id === invitationId ? { ...inv, status: 'révoquée' } : inv
                ),
                auditLogs: ajouterJournalAuditScelle(
                  comp.auditLogs,
                  ctx.creerAudit(
                    'modification',
                    'Invitation collaborateur',
                    cible.id,
                    cible.code,
                    `Invitation révoquée pour ${cible.email}`
                  )
                ),
              },
            },
          },
        };
      });

      etat.afficherNotification({
        title: traduire('notifications.invitationRevoquee', { code: cible.code }),
        variant: 'info',
      });
      return { ok: true };
    },

    enregistrerSuccursale: (etablissement) => {
      ctx.modifierEntrepriseActive((c) => {
        const existe = (c.locations || []).some((x) => x.id === etablissement.id);
        return {
          ...c,
          locations: existe
            ? c.locations.map((x) => (x.id === etablissement.id ? etablissement : x))
            : [...(c.locations || []), etablissement],
        };
      });
      ctx.lireEtat().afficherNotification({
        title: traduire('notifications.succursaleEnregistree', { nom: etablissement.name }),
        variant: 'succes',
      });
    },

    enregistrerEntrepot: (entrepot) => {
      ctx.modifierEntrepriseActive((c) => {
        const existe = (c.warehouses || []).some((x) => x.id === entrepot.id);
        return {
          ...c,
          warehouses: existe
            ? c.warehouses.map((x) => (x.id === entrepot.id ? entrepot : x))
            : [...(c.warehouses || []), entrepot],
        };
      });
      ctx.lireEtat().afficherNotification({
        title: traduire('notifications.entrepotEnregistre', { nom: entrepot.name }),
        variant: 'succes',
      });
    },

    enregistrerCentreCout: (centreCout) => {
      ctx.modifierEntrepriseActive((c) => {
        const existe = c.costCenters.some((x) => x.id === centreCout.id);
        return {
          ...c,
          costCenters: existe
            ? c.costCenters.map((x) => (x.id === centreCout.id ? centreCout : x))
            : [...c.costCenters, centreCout],
        };
      });
      ctx.lireEtat().afficherNotification({
        title: traduire('notifications.centreCoutEnregistre', { nom: centreCout.name }),
        variant: 'succes',
      });
    },

    enregistrerChampPersonnalise: (champ) => {
      ctx.modifierEntrepriseActive((c) => {
        const existe = (c.customFieldDefs || []).some((x) => x.id === champ.id);
        return {
          ...c,
          customFieldDefs: existe
            ? c.customFieldDefs.map((x) => (x.id === champ.id ? champ : x))
            : [...(c.customFieldDefs || []), champ],
        };
      });
      ctx.lireEtat().afficherNotification({
        title: traduire('notifications.champPersoEnregistre', { label: champ.label }),
        variant: 'succes',
      });
    },

    enregistrerModeleRecurrent: (modele) => {
      ctx.modifierEntrepriseActive((c) => {
        const existe = (c.recurringTemplates || []).some((r) => r.id === modele.id);
        return {
          ...c,
          recurringTemplates: existe
            ? c.recurringTemplates.map((r) => (r.id === modele.id ? modele : r))
            : [modele, ...(c.recurringTemplates || [])],
          auditLogs: ajouterJournalAuditScelle(
            c.auditLogs,
            ctx.creerAudit(existe ? 'modification' : 'création', 'Modèle récurrent', modele.id, modele.name)
          ),
        };
      });
      ctx.lireEtat().afficherNotification({
        title: traduire('notifications.modeleRecurrentEnregistre', { nom: modele.name }),
        variant: 'succes',
      });
    },

    basculerStatutModeleRecurrent: (id) => {
      ctx.modifierEntrepriseActive((c) => ({
        ...c,
        recurringTemplates: (c.recurringTemplates || []).map((r) =>
          r.id === id ? { ...r, status: r.status === 'actif' ? 'en_pause' : 'actif' } : r
        ),
      }));
    },

    executerModeleRecurrentMaintenant: async (id, dateExecution, afficherSucces = true) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const acces = verifierAccesFonctionnalite(entreprise, etat.workspace.plans, 'automation');
      if (!acces.allowed) {
        etat.afficherNotification({
          title: obtenirDictionnaire().notifications.fonctionProRequise,
          description: acces.reason,
          variant: 'erreur',
        });
        return { ok: false, error: acces.reason };
      }
      const tpl = (entreprise.recurringTemplates || []).find((r) => r.id === id);
      if (!tpl) {
        return { ok: false, error: obtenirDictionnaire().notifications.modeleRecurrentIntrouvable };
      }
      const dateAUtiliser = dateExecution || tpl.nextRunDate || '2026-11-22';

      if (tpl.docCategory === 'facture') {
        const num = `${entreprise.settings.invoicePrefix}-REC-${String(entreprise.salesDocuments.length + 1).padStart(4, '0')}`;
        const sub = tpl.lines.reduce((s, l) => s + l.subtotalCents, 0);
        const taxe = tpl.lines.reduce((s, l) => s + l.taxCents, 0);
        const tot = tpl.lines.reduce((s, l) => s + l.totalCents, 0);
        const doc: DocumentVente = {
          id: identifiantSuivantMoteur('inv'),
          type: 'facture',
          number: num,
          customerId: tpl.contactId || entreprise.customers[0]?.id || '',
          date: dateAUtiliser,
          dueDate: avancerDateRecurrente(dateAUtiliser, 'mensuel'),
          currency: tpl.currency,
          exchangeRate: tpl.exchangeRate || 1,
          lines: tpl.lines.map((l) => ({ ...l, id: identifiantSuivantMoteur('sl') })),
          shippingCents: 0,
          depositAppliedCents: 0,
          subtotalCents: sub,
          discountTotalCents: 0,
          taxTotalCents: taxe,
          withholdingCents: 0,
          totalCents: tot,
          paidCents: 0,
          status: 'envoyée',
          notes: `${tpl.memo} (Généré depuis modèle récurrent : ${tpl.name})`,
          templateStyle: 'moderne',
          shareToken: `pub_${Date.now().toString(36)}`,
          createdAt: new Date().toISOString(),
        };
        const res = await etat.enregistrerDocumentVente(doc, true, afficherSucces);
        if (!res.ok) return res;
      } else if (tpl.docCategory === 'depense' || tpl.docCategory === 'facture_fournisseur') {
        const estDepense = tpl.docCategory === 'depense';
        const num = `${estDepense ? 'DEP' : entreprise.settings.billPrefix}-REC-${String(entreprise.purchaseDocuments.length + 1).padStart(4, '0')}`;
        const sub = tpl.lines.reduce((s, l) => s + l.subtotalCents, 0);
        const taxe = tpl.lines.reduce((s, l) => s + l.taxCents, 0);
        const tot = tpl.lines.reduce((s, l) => s + l.totalCents, 0);
        const pdoc: DocumentAchat = {
          id: identifiantSuivantMoteur(estDepense ? 'exp' : 'bill'),
          type: estDepense ? 'depense' : 'facture_fournisseur',
          number: num,
          vendorId: tpl.contactId || entreprise.vendors[0]?.id || '',
          date: dateAUtiliser,
          dueDate: estDepense ? dateAUtiliser : avancerDateRecurrente(dateAUtiliser, 'mensuel'),
          currency: tpl.currency,
          exchangeRate: tpl.exchangeRate || 1,
          paymentMethod: estDepense ? 'virement' : undefined,
          bankAccountId: estDepense ? tpl.bankAccountId || entreprise.bankAccounts[0]?.id : undefined,
          lines: tpl.lines.map((l) => ({ ...l, id: identifiantSuivantMoteur('pl') })),
          subtotalCents: sub,
          taxTotalCents: taxe,
          withholdingCents: 0,
          totalCents: tot,
          paidCents: estDepense ? tot : 0,
          status: estDepense ? 'payée' : 'approuvée',
          notes: `${tpl.memo} (Récurrence : ${tpl.name})`,
          createdAt: new Date().toISOString(),
        };
        const res = await etat.enregistrerDocumentAchat(pdoc, true, afficherSucces);
        if (!res.ok) return res;
      } else if (tpl.docCategory === 'ecriture' && tpl.journalLines && tpl.journalLines.length >= 2) {
        const jLines: LigneEcriture[] = tpl.journalLines.map((jl) => {
          const acc = entreprise.accounts.find((a) => a.id === jl.accountId) || entreprise.accounts[0];
          return {
            id: identifiantSuivantMoteur('jl'),
            accountId: acc.id,
            accountCode: acc.code,
            accountName: acc.name,
            description: jl.description,
            debitCents: jl.debitCents,
            creditCents: jl.creditCents,
            currency: tpl.currency || entreprise.settings.primaryCurrency,
          };
        });
        const res = await etat.comptabiliserEcritureManuelle({
          date: dateAUtiliser,
          journal: 'OD',
          reference: `REC-${tpl.id.slice(-4)}`,
          memo: tpl.memo || tpl.name,
          lines: jLines,
        }, afficherSucces);
        if (!res.ok) return res;
      }

      const prochaineDate = avancerDateRecurrente(dateAUtiliser, tpl.frequency);
      await ctx.modifierEntrepriseActive((comp) => ({
        ...comp,
        recurringTemplates: (comp.recurringTemplates || []).map((r) =>
          r.id === id
            ? {
                ...r,
                nextRunDate: prochaineDate,
                occurrencesGenerated: r.occurrencesGenerated + 1,
                lastRunAt: dateAUtiliser,
                status: r.endDate && prochaineDate > r.endDate ? 'terminé' : r.status,
              }
            : r
        ),
      }));
      return { ok: true };
    },

    executerTousModelesRecurrentsEchus: async (dateReference = '2026-11-22') => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const echus = (entreprise.recurringTemplates || []).filter(
        (r) => r.status === 'actif' && r.nextRunDate <= dateReference
      );
      let compteurGenerees = 0;
      for (const tpl of echus) {
        const res = await etat.executerModeleRecurrentMaintenant(tpl.id, tpl.nextRunDate, false);
        if (res.ok) compteurGenerees += 1;
      }
      if (compteurGenerees > 0) {
        etat.afficherNotification({
          title: traduire('notifications.operationsRecurrentesGenerees', { count: compteurGenerees }),
          variant: 'succes',
        });
      } else if (echus.length === 0) {
        etat.afficherNotification({
          title: obtenirDictionnaire().notifications.aucuneEcheanceRecurrente,
          variant: 'info',
        });
      }
      return { generatedCount: compteurGenerees };
    },

    enregistrerRegleAutomatisation: async (regle) => {
      const etat = ctx.lireEtat();
      const companyId = etat.obtenirEntrepriseActive().settings.id;
      const res = await clientApi.creerRegleAutomatisation(companyId, regle);
      if (!res.ok || !res.regle) {
        const error = res.error || "Impossible d'enregistrer la règle d'automatisation.";
        etat.afficherNotification({
          title: 'Enregistrement refusé',
          description: error,
          variant: 'erreur',
        });
        return { ok: false, error };
      }
      const regleEnregistree = res.regle;
      ctx.ecrireEtat((s) => {
        const company = s.workspace.companies[companyId];
        if (!company) return {};
        const rules = company.workflowRules || [];
        return {
          workspace: {
            ...s.workspace,
            companies: {
              ...s.workspace.companies,
              [companyId]: {
                ...company,
                workflowRules: [...rules.filter((x) => x.id !== regleEnregistree.id), regleEnregistree],
              },
            },
          },
        };
      });
      etat.afficherNotification({
        title: traduire('notifications.regleAutoEnregistree', { nom: regle.name }),
        variant: 'succes',
      });
      return { ok: true };
    },

    basculerRegleAutomatisation: async (id) => {
      const etat = ctx.lireEtat();
      const company = etat.obtenirEntrepriseActive();
      const companyId = company.settings.id;
      const res = await clientApi.basculerRegleAutomatisation(companyId, id);
      const isActive = res.isActive;
      if (!res.ok || typeof isActive !== 'boolean') {
        const error = res.error || "Impossible de modifier l'état de la règle d'automatisation.";
        etat.afficherNotification({
          title: 'Modification refusée',
          description: error,
          variant: 'erreur',
        });
        return { ok: false, error };
      }
      ctx.ecrireEtat((s) => {
        const currentCompany = s.workspace.companies[companyId];
        if (!currentCompany) return {};
        return {
          workspace: {
            ...s.workspace,
            companies: {
              ...s.workspace.companies,
              [companyId]: {
                ...currentCompany,
                workflowRules: (currentCompany.workflowRules || []).map((rule) =>
                  rule.id === id ? { ...rule, isActive } : rule
                ),
              },
            },
          },
        };
      });
      return { ok: true };
    },

    creerCalendrierEtalement: (calendrier) => {
      ctx.modifierEntrepriseActive((c) => ({
        ...c,
        deferredSchedules: [calendrier, ...(c.deferredSchedules || [])],
      }));
      ctx.lireEtat().afficherNotification({
        title: traduire('notifications.echeancierEtalementCree', { code: calendrier.code }),
        variant: 'succes',
      });
    },

    comptabiliserTrancheEtalement: (calendrierId, indiceTranche) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const cal = (entreprise.deferredSchedules || []).find((s) => s.id === calendrierId);
      if (!cal) return { ok: false, error: obtenirDictionnaire().notifications.echeancierIntrouvable };
      try {
        const je = comptabiliserEcheanceEtalement({
          schedule: cal,
          installmentIndex: indiceTranche,
          accounts: entreprise.accounts,
          periods: entreprise.fiscalPeriods,
          entryNumber: `OD-${String(entreprise.journalEntries.length + 1).padStart(4, '0')}`,
          createdBy: etat.currentUserName,
        });
        ctx.modifierEntrepriseActive((comp) => ({
          ...comp,
          deferredSchedules: (comp.deferredSchedules || []).map((s) => {
            if (s.id !== calendrierId) return s;
            const echeancesMaj = s.installments.map((inst) =>
              inst.index === indiceTranche ? { ...inst, posted: true, journalEntryId: je.id } : inst
            );
            const toutComptabilise = echeancesMaj.every((i) => i.posted);
            return {
              ...s,
              installments: echeancesMaj,
              status: toutComptabilise ? 'terminé' : 'en_cours',
            };
          }),
          journalEntries: ajouterEcritureScellee(comp.journalEntries, je),
          auditLogs: ajouterJournalAuditScelle(
            comp.auditLogs,
            ctx.creerAudit('validation', 'Étalement différé', cal.id, `${cal.code} #${indiceTranche}`)
          ),
        }), true);
        etat.afficherNotification({
          title: traduire('notifications.trancheEtalementComptabilisee', {
            index: indiceTranche,
            total: cal.monthsCount,
          }),
          variant: 'succes',
          canUndo: true,
        });
        return { ok: true };
      } catch (err) {
        const notifDict = obtenirDictionnaire().notifications;
        const msg = err instanceof Error ? err.message : notifDict.erreurGenerique;
        etat.afficherNotification({
          title: notifDict.etalementRefuse,
          description: msg,
          variant: 'erreur',
        });
        return { ok: false, error: msg };
      }
    },

    enregistrerVueRapport: (vue) => {
      const creee: VueRapportEnregistree = {
        ...vue,
        id: identifiantSuivantMoteur('rep'),
        createdAt: new Date().toISOString(),
      };
      ctx.modifierEntrepriseActive((c) => ({
        ...c,
        savedReports: [creee, ...(c.savedReports || [])],
      }));
      ctx.lireEtat().afficherNotification({
        title: traduire('notifications.vueRapportMemorisee', { nom: vue.name }),
        variant: 'succes',
      });
    },

    supprimerVueRapport: (id) => {
      ctx.modifierEntrepriseActive((c) => ({
        ...c,
        savedReports: (c.savedReports || []).filter((r) => r.id !== id),
      }));
    },

    enregistrerTacheInterne: (tache: TacheInterne) => {
      ctx.modifierEntrepriseActive((c) => {
        const liste = c.internalTasks || [];
        const existe = liste.some((t) => t.id === tache.id);
        return {
          ...c,
          internalTasks: existe ? liste.map((t) => (t.id === tache.id ? tache : t)) : [tache, ...liste],
        };
      });
      ctx.lireEtat().afficherNotification({
        title: traduire('notifications.tacheInterneEnregistree', { titre: tache.title }),
        variant: 'succes',
      });
    },

    basculerStatutTacheInterne: (tacheId: string) => {
      const ordre: TacheInterne['status'][] = ['à_faire', 'en_cours', 'terminée'];
      ctx.modifierEntrepriseActive((c) => ({
        ...c,
        internalTasks: (c.internalTasks || []).map((t) => {
          if (t.id !== tacheId) return t;
          const idx = ordre.indexOf(t.status);
          return { ...t, status: ordre[(idx + 1) % ordre.length] };
        }),
      }));
    },

    supprimerTacheInterne: (tacheId: string) => {
      ctx.modifierEntrepriseActive((c) => ({
        ...c,
        internalTasks: (c.internalTasks || []).filter((t) => t.id !== tacheId),
      }));
    },
  };
}
