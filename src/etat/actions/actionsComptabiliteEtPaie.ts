// ============================================================================
// ACTIONS COMPTABILITÉ, IMMOBILISATIONS, PAIE, NOTES DE FRAIS & PROJETS
// ============================================================================

import {
  ajouterJournalAuditScelle,
  construireEcritureValidee,
  identifiantSuivantMoteur,
} from '../../moteur/moteurComptable';
import { clientApi } from '../../services/clientApi';
import { verifierAccesFonctionnalite } from '../../services/serviceAbonnement';
import { obtenirDictionnaire, traduire } from '../../traductions';
import { dateDuJourDansFuseau } from '../../utilitaires/monnaie';
import type { ContexteActionsMagasin, EtatMagasinApplication } from '../typesMagasin';

type ActionsComptabiliteEtPaie = Pick<
  EtatMagasinApplication,
  | 'enregistrerCompte'
  | 'fusionnerComptes'
  | 'comptabiliserEcritureManuelle'
  | 'extournerEcriture'
  | 'basculerVerrouillagePeriode'
  | 'ajouterImmobilisation'
  | 'executerAmortissementImmobilisation'
  | 'cederImmobilisation'
  | 'enregistrerLigneBudget'
  | 'ajouterEmploye'
  | 'importerMassePaie'
  | 'executerPaieMensuelle'
  | 'mettreAJourStatutConge'
  | 'soumettreNoteFrais'
  | 'approuverNoteFrais'
  | 'rembourserNoteFrais'
  | 'refuserNoteFrais'
  | 'ajouterProjet'
  | 'enregistrerTempsPasse'
  | 'facturerTempsEnFacture'
  | 'enregistrerFeuilleTempsHebdo'
  | 'ajouterTacheProjet'
>;

export function creerActionsComptabiliteEtPaie(
  ctx: ContexteActionsMagasin
): ActionsComptabiliteEtPaie {
  return {
    enregistrerCompte: async (compte) => {
      const etat = ctx.lireEtat();
      const notifDict = obtenirDictionnaire().notifications;
      const res = await clientApi.enregistrerCompteComptableServeur(compte);
      if (!res.ok) {
        const msg = res.error || notifDict.erreurGenerique;
        etat.afficherNotification({
          title: notifDict.validationRefusee,
          description: msg,
          variant: 'erreur',
        });
        return { ok: false, error: msg };
      }
      await etat.initialiserDepuisApi();
      etat.afficherNotification({
        title: traduire('notifications.compteEnregistre', { code: compte.code }),
        variant: 'succes',
      });
      return { ok: true };
    },

    fusionnerComptes: async (sourceId, cibleId) => {
      if (sourceId === cibleId) return { ok: false, error: 'Sélectionnez deux comptes distincts.' };
      const etat = ctx.lireEtat();
      const notifDict = obtenirDictionnaire().notifications;
      const res = await clientApi.fusionnerComptesServeur(sourceId, cibleId);
      if (!res.ok) {
        const msg = res.error || notifDict.fusionRefuseeDesc;
        etat.afficherNotification({
          title: notifDict.fusionRefuseeImmuabilite,
          description: msg,
          variant: 'erreur',
        });
        return { ok: false, error: msg };
      }
      await etat.initialiserDepuisApi();
      etat.afficherNotification({
        title: notifDict.comptesFusionnesSucces,
        variant: 'succes',
      });
      return { ok: true };
    },

    comptabiliserEcritureManuelle: async ({ date, journal, reference, memo, lines }, afficherSucces = true) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      try {
        const je = construireEcritureValidee({
          entryNumber: `${journal}-${date.slice(0, 4)}-${String(entreprise.journalEntries.length + 1).padStart(4, '0')}`,
          date,
          journal,
          reference,
          memo,
          lines,
          sourceType: 'ecriture_manuelle',
          createdBy: etat.currentUserName,
          periods: entreprise.fiscalPeriods,
        });
        const resultatServeur = await clientApi.creerEcritureComptableServeur({
          entryNumber: je.entryNumber,
          date,
          journal,
          reference,
          memo,
          createdBy: etat.currentUserName,
          lines,
        });
        if (!resultatServeur.ok) {
          throw new Error(resultatServeur.error || obtenirDictionnaire().notifications.erreurComptable);
        }
        await etat.initialiserDepuisApi();
        if (afficherSucces) {
          etat.afficherNotification({
            title: traduire('notifications.ecritureValidee', {
              num: resultatServeur.entryNumber || je.entryNumber,
            }),
            variant: 'succes',
          });
        }
        return { ok: true };
      } catch (err) {
        const notifDict = obtenirDictionnaire().notifications;
        const msg = err instanceof Error ? err.message : notifDict.erreurGenerique;
        etat.afficherNotification({
          title: notifDict.ecritureRefusee,
          description: msg,
          variant: 'erreur',
        });
        return { ok: false, error: msg };
      }
    },

    extournerEcriture: async (ecritureId, motif) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const notifDict = obtenirDictionnaire().notifications;
      const orig = entreprise.journalEntries.find((j) => j.id === ecritureId);
      if (!orig) return { ok: false, error: notifDict.ecritureIntrouvable };
      if (orig.status === 'extournée') {
        return { ok: false, error: notifDict.ecritureDejaExtournee };
      }
      const reversalDate = dateDuJourDansFuseau(entreprise.settings.timezone);
      const res = await clientApi.extournerEcritureServeur(ecritureId, {
        reversalDate,
        reason: motif,
      });
      if (!res.ok) {
        const msg = res.error || notifDict.erreurGenerique;
        etat.afficherNotification({
          title: notifDict.extourneImpossible,
          description: msg,
          variant: 'erreur',
        });
        return { ok: false, error: msg };
      }
      await etat.initialiserDepuisApi();
      etat.afficherNotification({
        title: traduire('notifications.ecritureExtournee', { num: orig.entryNumber }),
        description: traduire('notifications.contrePassationGeneree', {
          num: res.entryNumber || '',
        }),
        variant: 'info',
      });
      return { ok: true };
    },

    basculerVerrouillagePeriode: async (periodeId) => {
      const etat = ctx.lireEtat();
      const resultat = await clientApi.basculerVerrouillagePeriode(periodeId);
      if (!resultat.ok) {
        etat.afficherNotification({
          title: resultat.error || 'Impossible de modifier le verrouillage de la période.',
          variant: 'erreur',
        });
        return;
      }
      ctx.modifierEntrepriseActive((c) => ({
        ...c,
        fiscalPeriods: c.fiscalPeriods.map((p) =>
          p.id === periodeId
            ? {
                ...p,
                isLocked: resultat.isLocked ?? !p.isLocked,
                lockedAt: (resultat.isLocked ?? !p.isLocked) ? new Date().toISOString() : undefined,
                lockedBy: (resultat.isLocked ?? !p.isLocked) ? etat.currentUserName : undefined,
              }
            : p
        ),
        auditLogs: ajouterJournalAuditScelle(
          c.auditLogs,
          ctx.creerAudit('verrouillage', 'Période fiscale', periodeId, 'Bascule verrouillage')
        ),
      }));
      etat.afficherNotification({
        title: obtenirDictionnaire().notifications.statutPeriodeMaj,
        variant: 'info',
      });
    },

    ajouterImmobilisation: async (immobilisation) => {
      const etat = ctx.lireEtat();
      const notifDict = obtenirDictionnaire().notifications;
      const res = await clientApi.ajouterImmobilisationServeur(immobilisation);
      if (!res.ok) {
        const msg = res.error || notifDict.erreurGenerique;
        etat.afficherNotification({
          title: notifDict.actionImpossible,
          description: msg,
          variant: 'erreur',
        });
        return { ok: false, error: msg };
      }
      await etat.initialiserDepuisApi();
      etat.afficherNotification({
        title: traduire('notifications.immoAjoutee', { nom: immobilisation.name }),
        variant: 'succes',
      });
      return { ok: true };
    },

    executerAmortissementImmobilisation: async (immobilisationId, date) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const notifDict = obtenirDictionnaire().notifications;
      const immo = entreprise.fixedAssets.find((a) => a.id === immobilisationId);
      const res = await clientApi.amortirImmobilisationServeur(immobilisationId, date);
      if (!res.ok) {
        const msg = res.error || notifDict.erreurGenerique;
        etat.afficherNotification({
          title: notifDict.actionImpossible,
          description: msg,
          variant: 'erreur',
        });
        return { ok: false, error: msg };
      }
      await etat.initialiserDepuisApi();
      etat.afficherNotification({
        title: traduire('notifications.amortissementComptabilise', { code: immo?.code || '' }),
        variant: 'succes',
      });
      return { ok: true };
    },

    cederImmobilisation: async ({ assetId, disposalDate, disposalAmountCents, bankAccountId }) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const notifDict = obtenirDictionnaire().notifications;
      const immo = entreprise.fixedAssets.find((a) => a.id === assetId);
      const res = await clientApi.cederImmobilisationServeur(assetId, {
        disposalDate,
        disposalAmountCents,
        bankAccountId,
      });
      if (!res.ok) {
        const msg = res.error || notifDict.erreurGenerique;
        etat.afficherNotification({
          title: notifDict.cessionRefusee,
          description: msg,
          variant: 'erreur',
        });
        return { ok: false, error: msg };
      }
      await etat.initialiserDepuisApi();
      etat.afficherNotification({
        title: traduire('notifications.cessionComptabilisee', { code: immo?.code || '' }),
        variant: 'succes',
      });
      return { ok: true };
    },

    enregistrerLigneBudget: async (ligne) => {
      const etat = ctx.lireEtat();
      const notifDict = obtenirDictionnaire().notifications;
      const res = await clientApi.enregistrerLigneBudgetServeur(ligne);
      if (!res.ok) {
        const msg = res.error || notifDict.erreurGenerique;
        etat.afficherNotification({
          title: notifDict.actionImpossible,
          description: msg,
          variant: 'erreur',
        });
        return { ok: false, error: msg };
      }
      await etat.initialiserDepuisApi();
      etat.afficherNotification({
        title: notifDict.budgetEnregistre,
        variant: 'succes',
      });
      return { ok: true };
    },

    ajouterEmploye: async (employe) => {
      const etat = ctx.lireEtat();
      const notifDict = obtenirDictionnaire().notifications;
      const acces = verifierAccesFonctionnalite(
        etat.obtenirEntrepriseActive(),
        etat.workspace.plans,
        'payroll'
      );
      if (!acces.allowed) {
        etat.afficherNotification({
          title: notifDict.paieReserveePro,
          description: acces.reason,
          variant: 'erreur',
        });
        return { ok: false, error: acces.reason };
      }
      const res = await clientApi.ajouterEmployeServeur(employe);
      if (!res.ok) {
        const msg = res.error || notifDict.erreurGenerique;
        etat.afficherNotification({
          title: notifDict.actionImpossible,
          description: msg,
          variant: 'erreur',
        });
        return { ok: false, error: msg };
      }
      await etat.initialiserDepuisApi();
      etat.afficherNotification({
        title: traduire('notifications.employeAjoute', {
          nom: `${employe.firstName} ${employe.lastName}`,
        }),
        variant: 'succes',
      });
      return { ok: true };
    },

    importerMassePaie: async ({ type, rows, confirmDuplicateExpenses }) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      if (type === 'employes') {
        const acces = verifierAccesFonctionnalite(entreprise, etat.workspace.plans, 'payroll');
        if (!acces.allowed) {
          etat.afficherNotification({
            title: obtenirDictionnaire().notifications.paieReserveePro,
            description: acces.reason,
            variant: 'erreur',
          });
          return {
            ok: false,
            createdCount: 0,
            rejectedCount: rows.length,
            rejected: [],
            error: acces.reason,
          };
        }
      }

      const res = await clientApi.importerMassePaieServeur({
        companyId: entreprise.settings.id,
        type,
        rows,
        confirmDuplicateExpenses,
      });

      if (!res.ok) {
        etat.afficherNotification({
          title: res.error || "Erreur lors de l'importation en lot.",
          variant: 'erreur',
        });
        return {
          ok: false,
          createdCount: 0,
          rejectedCount: res.rejectedCount,
          rejected: res.rejected,
          error: res.error,
        };
      }

      if (res.workspace) {
        ctx.ecrireEtat({ workspace: res.workspace });
      }

      if (res.createdCount > 0) {
        etat.afficherNotification({
          title: `${res.createdCount} élément(s) importé(s)`,
          description:
            res.rejectedCount > 0
              ? `${res.rejectedCount} ligne(s) ignorée(s) lors de la validation.`
              : undefined,
          variant: 'succes',
        });
      }

      return {
        ok: true,
        createdCount: res.createdCount,
        rejectedCount: res.rejectedCount,
        rejected: res.rejected,
      };
    },

    executerPaieMensuelle: async (libellePeriode, datePaiement, payerImmediatement, compteBancaireId) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const acces = verifierAccesFonctionnalite(entreprise, etat.workspace.plans, 'payroll');
      if (!acces.allowed) {
        etat.afficherNotification({
          title: obtenirDictionnaire().notifications.paieVerrouilleeForfait,
          description: acces.reason,
          variant: 'erreur',
        });
        return { ok: false, error: acces.reason };
      }
      const employesActifs = entreprise.employees.filter((e) => e.isActive);
      if (employesActifs.length === 0) {
        return { ok: false, error: obtenirDictionnaire().notifications.aucunEmployeActif };
      }
      const res = await clientApi.executerCyclePaieSnapshot({
        periodLabel: libellePeriode,
        payDate: datePaiement,
        payImmediately: payerImmediatement,
        bankAccountId: compteBancaireId,
      });
      const payRun = res.payRun;
      const journalEntry = res.journalEntry;
      if (!res.ok || !payRun || !journalEntry) {
        const error = res.error || obtenirDictionnaire().notifications.erreurGenerique;
        etat.afficherNotification({
          title: error,
          variant: 'erreur',
        });
        return { ok: false, error };
      }

      const companyId = entreprise.settings.id;
      ctx.ecrireEtat((current) => {
        const company = current.workspace.companies[companyId];
        if (!company) return {};
        return {
          workspace: {
            ...current.workspace,
            companies: {
              ...current.workspace.companies,
              [companyId]: {
                ...company,
                payRuns: [payRun, ...company.payRuns],
                journalEntries: [journalEntry, ...company.journalEntries],
              },
            },
          },
        };
      });
      await etat.initialiserDepuisApi();
      etat.afficherNotification({
        title: traduire('notifications.paieComptabilisee', { periode: libellePeriode }),
        variant: 'succes',
      });
      return { ok: true };
    },

    mettreAJourStatutConge: async (congeId, statut) => {
      const etat = ctx.lireEtat();
      const notifDict = obtenirDictionnaire().notifications;
      const res = await clientApi.majStatutCongeServeur(congeId, statut);
      if (!res.ok) {
        const msg = res.error || notifDict.erreurGenerique;
        etat.afficherNotification({
          title: notifDict.actionImpossible,
          description: msg,
          variant: 'erreur',
        });
        return { ok: false, error: msg };
      }
      await etat.initialiserDepuisApi();
      etat.afficherNotification({
        title: traduire('notifications.demandeCongeStatut', {
          statut: traduire(`statuts.${statut}`, statut),
        }),
        variant: 'info',
      });
      return { ok: true };
    },

    soumettreNoteFrais: async (note) => {
      const etat = ctx.lireEtat();
      const notifDict = obtenirDictionnaire().notifications;
      const res = await clientApi.soumettreNoteFraisServeur(note);
      if (!res.ok) {
        const msg = res.error || notifDict.erreurGenerique;
        etat.afficherNotification({
          title: notifDict.actionImpossible,
          description: msg,
          variant: 'erreur',
        });
        return { ok: false, error: msg };
      }
      await etat.initialiserDepuisApi();
      etat.afficherNotification({
        title: traduire('notifications.ndfSoumise', { num: res.number || '' }),
        variant: 'succes',
      });
      return { ok: true };
    },

    approuverNoteFrais: async (noteId) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const notifDict = obtenirDictionnaire().notifications;
      const note = (entreprise.expenseClaims || []).find((x) => x.id === noteId);
      const res = await clientApi.approuverNoteFraisServeur(noteId);
      if (!res.ok) {
        const msg = res.error || notifDict.erreurGenerique;
        etat.afficherNotification({
          title: notifDict.approbationRefusee,
          description: msg,
          variant: 'erreur',
        });
        return { ok: false, error: msg };
      }
      await etat.initialiserDepuisApi();
      etat.afficherNotification({
        title: traduire('notifications.ndfApprouvee', { num: note?.number || '' }),
        variant: 'succes',
      });
      return { ok: true };
    },

    rembourserNoteFrais: async (noteId, compteBancaireId, date) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const notifDict = obtenirDictionnaire().notifications;
      const note = (entreprise.expenseClaims || []).find((x) => x.id === noteId);
      const res = await clientApi.rembourserNoteFraisServeur(noteId, {
        bankAccountId: compteBancaireId,
        date,
      });
      if (!res.ok) {
        const msg = res.error || notifDict.erreurGenerique;
        etat.afficherNotification({
          title: notifDict.remboursementRefuse,
          description: msg,
          variant: 'erreur',
        });
        return { ok: false, error: msg };
      }
      await etat.initialiserDepuisApi();
      etat.afficherNotification({
        title: traduire('notifications.ndfRemboursee', { num: note?.number || '' }),
        variant: 'succes',
      });
      return { ok: true };
    },

    refuserNoteFrais: async (noteId) => {
      const etat = ctx.lireEtat();
      const notifDict = obtenirDictionnaire().notifications;
      const res = await clientApi.refuserNoteFraisServeur(noteId);
      if (!res.ok) {
        const msg = res.error || notifDict.erreurGenerique;
        etat.afficherNotification({
          title: notifDict.actionImpossible,
          description: msg,
          variant: 'erreur',
        });
        return { ok: false, error: msg };
      }
      await etat.initialiserDepuisApi();
      etat.afficherNotification({
        title: notifDict.ndfRefusee,
        variant: 'info',
      });
      return { ok: true };
    },

    ajouterProjet: async (projet) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const acces = verifierAccesFonctionnalite(entreprise, etat.workspace.plans, 'projects');
      if (!acces.allowed) {
        const error = acces.reason || obtenirDictionnaire().notifications.projetsReservesPro;
        etat.afficherNotification({
          title: obtenirDictionnaire().notifications.projetsReservesPro,
          description: error,
          variant: 'erreur',
        });
        return { ok: false, error };
      }

      const codeNet = projet.code.trim().toUpperCase();
      const nomNet = projet.name.trim();
      if (!codeNet || !nomNet) {
        return { ok: false, error: 'Le code et le nom du projet sont obligatoires.' };
      }
      if (
        entreprise.projects.some(
          (p) => p.id !== projet.id && p.code.trim().toUpperCase() === codeNet
        )
      ) {
        return { ok: false, error: `Un projet utilise déjà le code « ${codeNet} ».` };
      }
      const client = entreprise.customers.find((c) => c.id === projet.customerId);
      if (!client) {
        return { ok: false, error: 'Veuillez associer un client valide au projet.' };
      }
      if (!projet.startDate || !projet.endDate || projet.endDate < projet.startDate) {
        return {
          ok: false,
          error: 'La date de fin du projet doit être postérieure ou égale à la date de début.',
        };
      }
      if (
        projet.budgetRevenueCents < 0 ||
        projet.budgetCostCents < 0 ||
        projet.hourlyRateCents < 0
      ) {
        return { ok: false, error: 'Les budgets et le taux horaire doivent être positifs ou nuls.' };
      }

      const projetPropre = {
        ...projet,
        id: projet.id || identifiantSuivantMoteur('prj'),
        code: codeNet,
        name: nomNet,
        tasks: projet.tasks || [],
      };

      const res = await clientApi.enregistrerProjetServeur(projetPropre);
      if (!res.ok) {
        const msg = res.error || obtenirDictionnaire().notifications.erreurGenerique;
        etat.afficherNotification({
          title: obtenirDictionnaire().notifications.actionImpossible,
          description: msg,
          variant: 'erreur',
        });
        return { ok: false, error: msg };
      }
      await etat.initialiserDepuisApi();
      const projetServeur =
        ctx
          .lireEtat()
          .obtenirEntrepriseActive()
          .projects.find((p) => p.code === codeNet) ||
        res.project ||
        projetPropre;
      etat.afficherNotification({
        title: traduire('notifications.projetCree', { nom: projetServeur.name }),
        description: `${projetServeur.code} · ${client.name}`,
        variant: 'succes',
      });
      return { ok: true, project: projetServeur };
    },

    enregistrerTempsPasse: async (saisie) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const proj = entreprise.projects.find((p) => p.id === saisie.projectId);
      if (!proj) {
        return { ok: false, error: 'Veuillez sélectionner un projet valide avant d’enregistrer des heures.' };
      }
      const emp = entreprise.employees.find((e) => e.id === saisie.employeeId);
      if (!emp) {
        return { ok: false, error: 'Veuillez sélectionner un collaborateur valide.' };
      }
      const heures = Number(saisie.hours);
      if (!Number.isFinite(heures) || heures <= 0) {
        return { ok: false, error: 'La durée enregistrée doit être strictement supérieure à 0 h.' };
      }
      const heuresArrondies = Math.round(heures * 100) / 100;
      const res = await clientApi.enregistrerSaisieTempsServeur({
        ...saisie,
        hours: heuresArrondies,
        hourlyRateCents: saisie.hourlyRateCents ?? proj.hourlyRateCents,
        description: saisie.description.trim() || 'Temps passé',
        isBilled: false,
      });
      if (!res.ok) {
        const msg = res.error || obtenirDictionnaire().notifications.erreurGenerique;
        etat.afficherNotification({
          title: obtenirDictionnaire().notifications.actionImpossible,
          description: msg,
          variant: 'erreur',
        });
        return { ok: false, error: msg };
      }
      await etat.initialiserDepuisApi();
      ctx.lireEtat().afficherNotification({
        title: traduire('notifications.heuresEnregistrees', { heures: heuresArrondies }),
        description: `${proj.code} · ${emp.firstName} ${emp.lastName}`,
        variant: 'succes',
      });
      return { ok: true };
    },

    facturerTempsEnFacture: async (projetId, saisieIds, options) => {
      const mode = options?.mode === 'validee' ? 'validee' : 'brouillon';
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const notifDict = obtenirDictionnaire().notifications;
      const acces = verifierAccesFonctionnalite(entreprise, etat.workspace.plans, 'projects');
      if (!acces.allowed) {
        etat.afficherNotification({
          title: notifDict.factuProjetsReserveePro,
          description: acces.reason,
          variant: 'erreur',
        });
        return { ok: false, error: acces.reason };
      }
      const proj = entreprise.projects.find((p) => p.id === projetId);
      if (!proj) {
        return { ok: false, error: notifDict.projetIntrouvable };
      }
      const client = entreprise.customers.find((cu) => cu.id === proj.customerId);
      const res = await clientApi.facturerHeuresProjetServeur(projetId, {
        timeEntryIds: saisieIds,
        mode,
      });
      if (!res.ok) {
        const msg = res.error || notifDict.aucuneHeureFacturable;
        etat.afficherNotification({
          title: 'Facturation refusée',
          description: msg,
          variant: 'erreur',
        });
        return { ok: false, error: msg };
      }
      await etat.initialiserDepuisApi();
      const numFacture = res.invoiceNumber || '';
      const statutFinal = res.status || (mode === 'validee' ? 'envoyée' : 'brouillon');
      etat.afficherNotification({
        title:
          mode === 'validee'
            ? `Facture ${numFacture} émise et comptabilisée`
            : `Brouillon ${numFacture} créé`,
        description: client
          ? `${saisieIds.length} saisie(s) marquée(s) comme facturée(s) pour ${client.name}.`
          : undefined,
        variant: 'succes',
      });
      return { ok: true, invoiceNumber: numFacture, status: statutFinal };
    },

    enregistrerFeuilleTempsHebdo: async ({ projectId, employeeId, entries }) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const proj = entreprise.projects.find((p) => p.id === projectId);
      if (!proj) {
        return { ok: false, error: 'Veuillez sélectionner un projet valide.' };
      }
      const emp = entreprise.employees.find((e) => e.id === employeeId);
      if (!emp) {
        return { ok: false, error: 'Veuillez sélectionner un collaborateur valide.' };
      }
      const saisiesValides = entries.filter((e) => Number.isFinite(e.hours) && e.hours > 0);
      if (saisiesValides.length === 0) {
        return {
          ok: false,
          error: 'Saisissez au moins une journée avec un nombre d’heures supérieur à 0.',
        };
      }
      const entriesPropres = saisiesValides.map((e) => ({
        date: e.date,
        hours: Math.round(e.hours * 100) / 100,
        description: e.description.trim() || 'Feuille de temps hebdomadaire',
        isBillable: e.isBillable,
      }));
      const res = await clientApi.enregistrerFeuilleTempsHebdoServeur({
        projectId,
        employeeId,
        entries: entriesPropres,
      });
      if (!res.ok) {
        const msg = res.error || obtenirDictionnaire().notifications.erreurGenerique;
        etat.afficherNotification({
          title: obtenirDictionnaire().notifications.actionImpossible,
          description: msg,
          variant: 'erreur',
        });
        return { ok: false, error: msg };
      }
      await etat.initialiserDepuisApi();
      const totalHeures =
        Math.round(entriesPropres.reduce((s, e) => s + e.hours, 0) * 100) / 100;
      const createdCount = res.createdCount ?? entriesPropres.length;
      etat.afficherNotification({
        title: traduire('notifications.feuilleHebdoEnregistree', { heures: totalHeures }),
        description: `${createdCount} saisie(s) enregistrée(s) · ${emp.firstName} ${emp.lastName}`,
        variant: 'succes',
      });
      return { ok: true, createdCount };
    },

    ajouterTacheProjet: async (projetId, tache) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const proj = entreprise.projects.find((p) => p.id === projetId);
      if (!proj) {
        return { ok: false, error: 'Projet introuvable.' };
      }
      const titreNet = tache.title.trim();
      if (!titreNet) {
        return { ok: false, error: 'Le titre de la tâche est obligatoire.' };
      }
      const res = await clientApi.ajouterTacheProjetServeur(projetId, {
        ...tache,
        title: titreNet,
      });
      if (!res.ok) {
        const msg = res.error || obtenirDictionnaire().notifications.erreurGenerique;
        etat.afficherNotification({
          title: obtenirDictionnaire().notifications.actionImpossible,
          description: msg,
          variant: 'erreur',
        });
        return { ok: false, error: msg };
      }
      await etat.initialiserDepuisApi();
      ctx.lireEtat().afficherNotification({
        title: traduire('notifications.tacheProjetAjoutee', { titre: titreNet }),
        variant: 'succes',
      });
      return { ok: true };
    },
  };
}
