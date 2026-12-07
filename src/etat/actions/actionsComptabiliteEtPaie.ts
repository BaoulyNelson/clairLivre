// ============================================================================
// ACTIONS COMPTABILITÉ, IMMOBILISATIONS, PAIE, NOTES DE FRAIS & PROJETS
// ============================================================================

import {
  comptabiliserProvisionNoteFrais,
  comptabiliserRemboursementNoteFrais,
} from '../../moteur/moteurAvance';
import {
  ajouterEcritureScellee,
  ajouterJournalAuditScelle,
  calculerMontantsBulletinPaie,
  comptabiliserAmortissement,
  comptabiliserCessionImmobilisation,
  comptabiliserCyclePaie,
  comptabiliserDocumentVente,
  construireEcritureValidee,
  creerEcritureExtourne,
  identifiantSuivantMoteur,
} from '../../moteur/moteurComptable';
import type {
  BulletinPaie,
  CyclePaie,
  DocumentVente,
  NoteFraisEmploye,
  SaisieTemps,
  StatutDocumentVente,
} from '../../types/comptabilite';
import { verifierAccesFonctionnalite } from '../../services/serviceAbonnement';
import { clientApi } from '../../services/clientApi';
import { obtenirDictionnaire, traduire } from '../../traductions';
import { dateDuJourDansFuseau, pourcentageDeCentimes } from '../../utilitaires/monnaie';
import type { ContexteActionsMagasin, EtatMagasinApplication } from '../typesMagasin';

function ajouterJoursIsoDate(dateIso: string, jours: number): string {
  const [a, m, j] = dateIso.slice(0, 10).split('-').map(Number);
  const dt = new Date(Date.UTC(a || 2026, (m || 1) - 1, (j || 1) + jours));
  return dt.toISOString().slice(0, 10);
}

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
    enregistrerCompte: (compte) => {
      ctx.modifierEntrepriseActive((c) => {
        const existe = c.accounts.some((a) => a.id === compte.id);
        return {
          ...c,
          accounts: existe ? c.accounts.map((a) => (a.id === compte.id ? compte : a)) : [...c.accounts, compte],
          auditLogs: ajouterJournalAuditScelle(
            c.auditLogs,
            ctx.creerAudit(
              existe ? 'modification' : 'création',
              'Compte comptable',
              compte.id,
              `${compte.code} ${compte.name}`
            )
          ),
        };
      });
      ctx.lireEtat().afficherNotification({
        title: traduire('notifications.compteEnregistre', { code: compte.code }),
        variant: 'succes',
      });
    },

    fusionnerComptes: (sourceId, cibleId) => {
      if (sourceId === cibleId) return;
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const cible = entreprise.accounts.find((a) => a.id === cibleId);
      if (!cible) return;
      const possedeEcritures = entreprise.journalEntries.some((je) =>
        je.lines.some((l) => l.accountId === sourceId)
      );
      if (possedeEcritures) {
        const notifDict = obtenirDictionnaire().notifications;
        etat.afficherNotification({
          title: notifDict.fusionRefuseeImmuabilite,
          description: notifDict.fusionRefuseeDesc,
          variant: 'erreur',
        });
        return;
      }
      ctx.modifierEntrepriseActive((comp) => ({
        ...comp,
        accounts: comp.accounts.filter((a) => a.id !== sourceId),
        auditLogs: ajouterJournalAuditScelle(
          comp.auditLogs,
          ctx.creerAudit('modification', 'Fusion comptes', sourceId, `Fusionné vers ${cible.code}`)
        ),
      }), true);
      etat.afficherNotification({
        title: obtenirDictionnaire().notifications.comptesFusionnesSucces,
        variant: 'succes',
        canUndo: true,
      });
    },

    comptabiliserEcritureManuelle: ({ date, journal, reference, memo, lines }) => {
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
        ctx.modifierEntrepriseActive((comp) => ({
          ...comp,
          journalEntries: ajouterEcritureScellee(comp.journalEntries, je),
          auditLogs: ajouterJournalAuditScelle(
            comp.auditLogs,
            ctx.creerAudit('création', 'Écriture manuelle', je.id, je.entryNumber, memo)
          ),
        }), true);
        etat.afficherNotification({
          title: traduire('notifications.ecritureValidee', { num: je.entryNumber }),
          variant: 'succes',
          canUndo: true,
        });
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

    extournerEcriture: (ecritureId, motif) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const orig = entreprise.journalEntries.find((j) => j.id === ecritureId);
      if (!orig) return { ok: false, error: obtenirDictionnaire().notifications.ecritureIntrouvable };
      if (orig.status === 'extournée') {
        return { ok: false, error: obtenirDictionnaire().notifications.ecritureDejaExtournee };
      }
      try {
        const aujourdhui = '2026-11-22';
        const ext = creerEcritureExtourne({
          original: orig,
          reversalDate: aujourdhui,
          entryNumber: `OD-EXT-${String(entreprise.journalEntries.length + 1).padStart(4, '0')}`,
          reason: motif,
          createdBy: etat.currentUserName,
          periods: entreprise.fiscalPeriods,
        });
        ctx.modifierEntrepriseActive((comp) => {
          const maj = comp.journalEntries.map((j) =>
            j.id === ecritureId ? { ...j, status: 'extournée' as const, reversedById: ext.id } : j
          );
          return {
            ...comp,
            journalEntries: ajouterEcritureScellee(maj, ext),
            auditLogs: ajouterJournalAuditScelle(
              comp.auditLogs,
              ctx.creerAudit('extourne', 'Écriture comptable', orig.id, orig.entryNumber, motif)
            ),
          };
        }, true);
        etat.afficherNotification({
          title: traduire('notifications.ecritureExtournee', { num: orig.entryNumber }),
          description: traduire('notifications.contrePassationGeneree', { num: ext.entryNumber }),
          variant: 'info',
          canUndo: true,
        });
        return { ok: true };
      } catch (err) {
        const notifDict = obtenirDictionnaire().notifications;
        const msg = err instanceof Error ? err.message : notifDict.erreurGenerique;
        etat.afficherNotification({
          title: notifDict.extourneImpossible,
          description: msg,
          variant: 'erreur',
        });
        return { ok: false, error: msg };
      }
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

    ajouterImmobilisation: (immobilisation) => {
      ctx.modifierEntrepriseActive((c) => ({
        ...c,
        fixedAssets: [immobilisation, ...c.fixedAssets],
      }));
      ctx.lireEtat().afficherNotification({
        title: traduire('notifications.immoAjoutee', { nom: immobilisation.name }),
        variant: 'succes',
      });
    },

    executerAmortissementImmobilisation: (immobilisationId, date) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const immo = entreprise.fixedAssets.find((a) => a.id === immobilisationId);
      if (!immo) return { ok: false, error: obtenirDictionnaire().notifications.immoIntrouvable };
      if (immo.status === 'cédée') {
        return { ok: false, error: obtenirDictionnaire().notifications.immoDejaCedee };
      }
      const amortissable = Math.max(
        0,
        immo.acquisitionCostCents - immo.residualValueCents - immo.accumulatedDepCents
      );
      if (amortissable <= 0) {
        return { ok: false, error: obtenirDictionnaire().notifications.immoTotalementAmortie };
      }
      const mensuel = Math.min(
        amortissable,
        Math.round((immo.acquisitionCostCents - immo.residualValueCents) / (immo.usefulLifeYears * 12))
      );
      try {
        const je = comptabiliserAmortissement({
          asset: immo,
          amountCents: mensuel,
          date,
          accounts: entreprise.accounts,
          periods: entreprise.fiscalPeriods,
          entryNumber: `IM-${date.slice(0, 4)}-${String(entreprise.journalEntries.length + 1).padStart(4, '0')}`,
          createdBy: etat.currentUserName,
        });
        ctx.modifierEntrepriseActive((comp) => ({
          ...comp,
          fixedAssets: comp.fixedAssets.map((a) =>
            a.id === immobilisationId ? { ...a, accumulatedDepCents: a.accumulatedDepCents + mensuel } : a
          ),
          journalEntries: ajouterEcritureScellee(comp.journalEntries, je),
          auditLogs: ajouterJournalAuditScelle(
            comp.auditLogs,
            ctx.creerAudit('validation', 'Amortissement', immo.id, immo.code, `${mensuel} cts`)
          ),
        }), true);
        etat.afficherNotification({
          title: traduire('notifications.amortissementComptabilise', { code: immo.code }),
          variant: 'succes',
          canUndo: true,
        });
        return { ok: true };
      } catch (err) {
        return {
          ok: false,
          error:
            err instanceof Error ? err.message : obtenirDictionnaire().notifications.erreurGenerique,
        };
      }
    },

    cederImmobilisation: ({ assetId, disposalDate, disposalAmountCents, bankAccountId }) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const immo = entreprise.fixedAssets.find((a) => a.id === assetId);
      if (!immo) return { ok: false, error: obtenirDictionnaire().notifications.immoIntrouvable };
      const compteBanque = bankAccountId
        ? entreprise.bankAccounts.find((b) => b.id === bankAccountId)
        : entreprise.bankAccounts[0];
      try {
        const je = comptabiliserCessionImmobilisation({
          asset: immo,
          disposalDate,
          disposalAmountCents,
          bankAccount: compteBanque,
          accounts: entreprise.accounts,
          periods: entreprise.fiscalPeriods,
          entryNumber: `IM-${disposalDate.slice(0, 4)}-${String(entreprise.journalEntries.length + 1).padStart(4, '0')}`,
          createdBy: etat.currentUserName,
        });
        ctx.modifierEntrepriseActive((comp) => ({
          ...comp,
          fixedAssets: comp.fixedAssets.map((a) =>
            a.id === assetId ? { ...a, status: 'cédée', disposalDate, disposalAmountCents } : a
          ),
          journalEntries: ajouterEcritureScellee(comp.journalEntries, je),
          auditLogs: ajouterJournalAuditScelle(
            comp.auditLogs,
            ctx.creerAudit('validation', 'Cession immobilisation', immo.id, immo.code, `Prix : ${disposalAmountCents} cts`)
          ),
        }), true);
        etat.afficherNotification({
          title: traduire('notifications.cessionComptabilisee', { code: immo.code }),
          variant: 'succes',
          canUndo: true,
        });
        return { ok: true };
      } catch (err) {
        const notifDict = obtenirDictionnaire().notifications;
        const msg = err instanceof Error ? err.message : notifDict.erreurGenerique;
        etat.afficherNotification({
          title: notifDict.cessionRefusee,
          description: msg,
          variant: 'erreur',
        });
        return { ok: false, error: msg };
      }
    },

    enregistrerLigneBudget: (ligne) => {
      ctx.modifierEntrepriseActive((c) => {
        const existe = c.budgets.some((b) => b.id === ligne.id);
        return {
          ...c,
          budgets: existe ? c.budgets.map((b) => (b.id === ligne.id ? ligne : b)) : [...c.budgets, ligne],
        };
      });
      ctx.lireEtat().afficherNotification({
        title: obtenirDictionnaire().notifications.budgetEnregistre,
        variant: 'succes',
      });
    },

    ajouterEmploye: (employe) => {
      const etat = ctx.lireEtat();
      const acces = verifierAccesFonctionnalite(
        etat.obtenirEntrepriseActive(),
        etat.workspace.plans,
        'payroll'
      );
      if (!acces.allowed) {
        etat.afficherNotification({
          title: obtenirDictionnaire().notifications.paieReserveePro,
          description: acces.reason,
          variant: 'erreur',
        });
        return;
      }
      ctx.modifierEntrepriseActive((c) => ({
        ...c,
        employees: [employe, ...c.employees],
      }));
      etat.afficherNotification({
        title: traduire('notifications.employeAjoute', {
          nom: `${employe.firstName} ${employe.lastName}`,
        }),
        variant: 'succes',
      });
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

    executerPaieMensuelle: (libellePeriode, datePaiement, payerImmediatement, compteBancaireId) => {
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
      const cycleId = identifiantSuivantMoteur('pr');

      const bulletins: BulletinPaie[] = employesActifs.map((emp) =>
        calculerMontantsBulletinPaie({
          payRunId: cycleId,
          employeeId: emp.id,
          employeeName: `${emp.firstName} ${emp.lastName}`,
          periodLabel: libellePeriode,
          baseSalaryCents: emp.baseSalaryCents,
          allowanceCents: emp.transportAllowanceCents,
          status: payerImmediatement ? 'payé' : 'calculé',
          countryPackCode: entreprise.settings.countryPackCode,
          baseCurrency: entreprise.settings.primaryCurrency,
        })
      );

      const pr: CyclePaie = {
        id: cycleId,
        periodLabel: libellePeriode,
        payDate: datePaiement,
        startDate: datePaiement.slice(0, 7) + '-01',
        endDate: datePaiement,
        payslips: bulletins,
        totalGrossCents: bulletins.reduce((s, p) => s + p.grossSalaryCents, 0),
        totalNetCents: bulletins.reduce((s, p) => s + p.netPayableCents, 0),
        totalEmployerCostCents: bulletins.reduce((s, p) => s + p.totalEmployerCostCents, 0),
        status: payerImmediatement ? 'payé' : 'validé',
        bankAccountId: compteBancaireId,
      };

      const compteBanque = compteBancaireId
        ? entreprise.bankAccounts.find((b) => b.id === compteBancaireId)
        : undefined;
      try {
        const je = comptabiliserCyclePaie({
          payRun: pr,
          bankAccount: payerImmediatement ? compteBanque : undefined,
          accounts: entreprise.accounts,
          periods: entreprise.fiscalPeriods,
          entryNumber: `PA-${datePaiement.slice(0, 4)}-${String(entreprise.journalEntries.length + 1).padStart(4, '0')}`,
          createdBy: etat.currentUserName,
          countryPackCode: entreprise.settings.countryPackCode,
        });
        pr.journalEntryId = je.id;
        ctx.modifierEntrepriseActive((comp) => ({
          ...comp,
          payRuns: [pr, ...comp.payRuns],
          journalEntries: ajouterEcritureScellee(comp.journalEntries, je),
          auditLogs: ajouterJournalAuditScelle(
            comp.auditLogs,
            ctx.creerAudit('validation', 'Cycle de paie', pr.id, libellePeriode, `${bulletins.length} bulletins comptabilisés`)
          ),
        }), true);
        etat.afficherNotification({
          title: traduire('notifications.paieComptabilisee', { periode: libellePeriode }),
          variant: 'succes',
          canUndo: true,
        });
        return { ok: true };
      } catch (err) {
        return {
          ok: false,
          error:
            err instanceof Error ? err.message : obtenirDictionnaire().notifications.erreurGenerique,
        };
      }
    },

    mettreAJourStatutConge: (congeId, statut) => {
      ctx.modifierEntrepriseActive((c) => ({
        ...c,
        leaveRequests: c.leaveRequests.map((l) => (l.id === congeId ? { ...l, status: statut } : l)),
      }));
      ctx.lireEtat().afficherNotification({
        title: traduire('notifications.demandeCongeStatut', {
          statut: traduire(`statuts.${statut}`, statut),
        }),
        variant: 'info',
      });
    },

    soumettreNoteFrais: (note) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const creee: NoteFraisEmploye = {
        ...note,
        id: identifiantSuivantMoteur('ec'),
        number: `NDF-2026-${String((entreprise.expenseClaims || []).length + 16).padStart(3, '0')}`,
        status: 'soumise',
      };
      ctx.modifierEntrepriseActive((comp) => ({
        ...comp,
        expenseClaims: [creee, ...(comp.expenseClaims || [])],
      }));
      etat.afficherNotification({
        title: traduire('notifications.ndfSoumise', { num: creee.number }),
        variant: 'succes',
      });
    },

    approuverNoteFrais: (noteId) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const note = (entreprise.expenseClaims || []).find((x) => x.id === noteId);
      if (!note) return { ok: false, error: obtenirDictionnaire().notifications.ndfIntrouvable };
      try {
        const je = comptabiliserProvisionNoteFrais({
          claim: note,
          accounts: entreprise.accounts,
          taxRates: entreprise.taxRates,
          periods: entreprise.fiscalPeriods,
          entryNumber: `OD-${note.date.slice(0, 4)}-${String(entreprise.journalEntries.length + 1).padStart(4, '0')}`,
          createdBy: etat.currentUserName,
        });
        ctx.modifierEntrepriseActive((comp) => ({
          ...comp,
          expenseClaims: (comp.expenseClaims || []).map((x) =>
            x.id === noteId ? { ...x, status: 'approuvée', accrualEntryId: je.id } : x
          ),
          journalEntries: ajouterEcritureScellee(comp.journalEntries, je),
          auditLogs: ajouterJournalAuditScelle(
            comp.auditLogs,
            ctx.creerAudit('validation', 'Note de frais employé', note.id, note.number)
          ),
        }), true);
        etat.afficherNotification({
          title: traduire('notifications.ndfApprouvee', { num: note.number }),
          variant: 'succes',
          canUndo: true,
        });
        return { ok: true };
      } catch (err) {
        const notifDict = obtenirDictionnaire().notifications;
        const msg = err instanceof Error ? err.message : notifDict.erreurGenerique;
        etat.afficherNotification({
          title: notifDict.approbationRefusee,
          description: msg,
          variant: 'erreur',
        });
        return { ok: false, error: msg };
      }
    },

    rembourserNoteFrais: (noteId, compteBancaireId, date) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const note = (entreprise.expenseClaims || []).find((x) => x.id === noteId);
      const banque = entreprise.bankAccounts.find((b) => b.id === compteBancaireId);
      if (!note || !banque) {
        return { ok: false, error: obtenirDictionnaire().notifications.ndfOuBanqueIntrouvable };
      }
      try {
        const je = comptabiliserRemboursementNoteFrais({
          claim: note,
          bankAccount: banque,
          date,
          accounts: entreprise.accounts,
          periods: entreprise.fiscalPeriods,
          entryNumber: `BQ-${date.slice(0, 4)}-${String(entreprise.journalEntries.length + 1).padStart(4, '0')}`,
          createdBy: etat.currentUserName,
        });
        ctx.modifierEntrepriseActive((comp) => ({
          ...comp,
          expenseClaims: (comp.expenseClaims || []).map((x) =>
            x.id === noteId
              ? {
                  ...x,
                  status: 'remboursée',
                  reimbursementEntryId: je.id,
                  reimbursedBankAccountId: compteBancaireId,
                  reimbursedAt: date,
                }
              : x
          ),
          journalEntries: ajouterEcritureScellee(comp.journalEntries, je),
          auditLogs: ajouterJournalAuditScelle(
            comp.auditLogs,
            ctx.creerAudit('validation', 'Remboursement frais', note.id, note.number)
          ),
        }), true);
        etat.afficherNotification({
          title: traduire('notifications.ndfRemboursee', { num: note.number }),
          variant: 'succes',
          canUndo: true,
        });
        return { ok: true };
      } catch (err) {
        const notifDict = obtenirDictionnaire().notifications;
        const msg = err instanceof Error ? err.message : notifDict.erreurGenerique;
        etat.afficherNotification({
          title: notifDict.remboursementRefuse,
          description: msg,
          variant: 'erreur',
        });
        return { ok: false, error: msg };
      }
    },

    refuserNoteFrais: (noteId) => {
      ctx.modifierEntrepriseActive((c) => ({
        ...c,
        expenseClaims: (c.expenseClaims || []).map((x) =>
          x.id === noteId ? { ...x, status: 'refusée' } : x
        ),
      }));
      ctx.lireEtat().afficherNotification({
        title: obtenirDictionnaire().notifications.ndfRefusee,
        variant: 'info',
      });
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

      const saveRes = await ctx.modifierEntrepriseActive((c) => ({
        ...c,
        projects: [projetPropre, ...c.projects],
        auditLogs: ajouterJournalAuditScelle(
          c.auditLogs,
          ctx.creerAudit(
            'création',
            'Projet',
            projetPropre.id,
            `${projetPropre.code} — ${projetPropre.name}`,
            `Client : ${client.name} · Statut : ${projetPropre.status}`
          )
        ),
      }));
      if (!saveRes.ok) {
        return { ok: false, error: saveRes.error };
      }
      etat.afficherNotification({
        title: traduire('notifications.projetCree', { nom: projetPropre.name }),
        description: `${projetPropre.code} · ${client.name}`,
        variant: 'succes',
      });
      return { ok: true, project: projetPropre };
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
      const nouvelleSaisie: SaisieTemps = {
        ...saisie,
        id: identifiantSuivantMoteur('te'),
        hours: Math.round(heures * 100) / 100,
        hourlyRateCents: saisie.hourlyRateCents ?? proj.hourlyRateCents,
        description: saisie.description.trim() || 'Temps passé',
        isBilled: false,
      };
      const saveRes = await ctx.modifierEntrepriseActive((c) => ({
        ...c,
        timeEntries: [nouvelleSaisie, ...c.timeEntries],
        auditLogs: ajouterJournalAuditScelle(
          c.auditLogs,
          ctx.creerAudit(
            'création',
            'Saisie de temps',
            nouvelleSaisie.id,
            `${proj.code} (${nouvelleSaisie.hours} h)`,
            `${emp.firstName} ${emp.lastName} · ${nouvelleSaisie.date}`
          )
        ),
      }));
      if (!saveRes.ok) {
        return { ok: false, error: saveRes.error };
      }
      ctx.lireEtat().afficherNotification({
        title: traduire('notifications.heuresEnregistrees', { heures: nouvelleSaisie.hours }),
        description: `${proj.code} · ${emp.firstName} ${emp.lastName}`,
        variant: 'succes',
      });
      return { ok: true };
    },

    facturerTempsEnFacture: async (projetId, saisieIds, options) => {
      const mode = options?.mode === 'validee' ? 'validee' : 'brouillon';
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const acces = verifierAccesFonctionnalite(entreprise, etat.workspace.plans, 'projects');
      if (!acces.allowed) {
        etat.afficherNotification({
          title: obtenirDictionnaire().notifications.factuProjetsReserveePro,
          description: acces.reason,
          variant: 'erreur',
        });
        return { ok: false, error: acces.reason };
      }
      const proj = entreprise.projects.find((p) => p.id === projetId);
      if (!proj) {
        return { ok: false, error: obtenirDictionnaire().notifications.projetIntrouvable };
      }
      const client = entreprise.customers.find((cu) => cu.id === proj.customerId);
      if (!client) {
        return {
          ok: false,
          error: 'Aucun client valide n’est associé à ce projet. Impossible de générer une facture.',
        };
      }
      const idSet = new Set(saisieIds);
      const saisies = entreprise.timeEntries.filter(
        (t) => idSet.has(t.id) && t.projectId === proj.id && t.isBillable && !t.isBilled
      );
      if (saisies.length === 0) {
        return { ok: false, error: obtenirDictionnaire().notifications.aucuneHeureFacturable };
      }

      const compteProduit =
        entreprise.accounts.find((a) => a.code === '4120' || a.code === '7060' || a.code === '706') ||
        entreprise.accounts.find((a) => a.type === 'produits' && a.isActive) ||
        entreprise.accounts[0];
      if (!compteProduit) {
        return {
          ok: false,
          error: 'Aucun compte comptable de produit n’est configuré dans le plan comptable.',
        };
      }

      const taxeParDefaut =
        (client.defaultTaxId
          ? entreprise.taxRates.find((tr) => tr.id === client.defaultTaxId && tr.isActive)
          : undefined) ||
        entreprise.taxRates.find(
          (tr) => tr.isActive && (tr.scope === 'ventes' || tr.scope === 'les_deux') && tr.ratePercent === 0
        ) ||
        entreprise.taxRates.find(
          (tr) => tr.isActive && (tr.scope === 'ventes' || tr.scope === 'les_deux')
        );
      const tauxTaxePct = taxeParDefaut?.ratePercent ?? 0;
      const taxRateId = taxeParDefaut?.id || '';

      const dateFacture = dateDuJourDansFuseau(entreprise.settings.timezone);
      const delaiJours = Math.max(0, Number(client.paymentTermsDays ?? 30));
      const dateEcheance = ajouterJoursIsoDate(dateFacture, delaiJours);
      const annee = dateFacture.slice(0, 4);
      const prefixe = entreprise.settings.invoicePrefix || 'FAC';
      const numerosExistants = new Set(entreprise.salesDocuments.map((d) => d.number));
      let seq = entreprise.salesDocuments.length + 1;
      let numFacture = `${prefixe}-${annee}-${String(seq).padStart(4, '0')}`;
      while (numerosExistants.has(numFacture)) {
        seq += 1;
        numFacture = `${prefixe}-${annee}-${String(seq).padStart(4, '0')}`;
      }

      const lignes = saisies.map((te) => {
        const sub = Math.round(te.hours * te.hourlyRateCents);
        const taxe = tauxTaxePct > 0 ? pourcentageDeCentimes(sub, tauxTaxePct) : 0;
        return {
          id: identifiantSuivantMoteur('sl'),
          description: `${proj.code} — ${te.description} (${te.hours} h · ${te.date})`,
          quantity: te.hours,
          unitPriceCents: te.hourlyRateCents,
          discountPercent: 0,
          taxRateId,
          accountId: compteProduit.id,
          projectId: proj.id,
          subtotalCents: sub,
          taxCents: taxe,
          totalCents: sub + taxe,
        };
      });

      const statutFinal: StatutDocumentVente = mode === 'validee' ? 'envoyée' : 'brouillon';
      const doc: DocumentVente = {
        id: identifiantSuivantMoteur('inv'),
        type: 'facture',
        number: numFacture,
        customerId: client.id,
        date: dateFacture,
        dueDate: dateEcheance,
        currency: client.currency || entreprise.settings.primaryCurrency,
        exchangeRate: 1,
        lines: lignes,
        shippingCents: 0,
        depositAppliedCents: 0,
        subtotalCents: lignes.reduce((s, l) => s + l.subtotalCents, 0),
        discountTotalCents: 0,
        taxTotalCents: lignes.reduce((s, l) => s + l.taxCents, 0),
        withholdingCents: 0,
        totalCents: lignes.reduce((s, l) => s + l.totalCents, 0),
        paidCents: 0,
        status: statutFinal,
        templateStyle: 'moderne',
        shareToken: `pub_${Date.now().toString(36)}`,
        createdAt: new Date().toISOString(),
      };

      let ecritureGeneree: ReturnType<typeof comptabiliserDocumentVente> | undefined;
      if (mode === 'validee') {
        try {
          ecritureGeneree = comptabiliserDocumentVente({
            doc,
            customerName: client.name,
            accounts: entreprise.accounts,
            taxRates: entreprise.taxRates,
            products: entreprise.products,
            periods: entreprise.fiscalPeriods,
            entryNumber: `EC-${annee}-${String(entreprise.journalEntries.length + 1).padStart(4, '0')}`,
            createdBy: etat.currentUserName,
          });
          doc.journalEntryId = ecritureGeneree.id;
        } catch (err) {
          const msg =
            err instanceof Error
              ? err.message
              : 'Impossible de comptabiliser la facture (vérifiez la période fiscale et les comptes).';
          etat.afficherNotification({
            title: 'Facturation refusée',
            description: msg,
            variant: 'erreur',
          });
          return { ok: false, error: msg };
        }
      }

      const idsFactures = new Set(saisies.map((s) => s.id));
      const saveRes = await ctx.modifierEntrepriseActive(
        (comp) => ({
          ...comp,
          salesDocuments: [doc, ...comp.salesDocuments],
          journalEntries: ecritureGeneree
            ? ajouterEcritureScellee(comp.journalEntries, ecritureGeneree)
            : comp.journalEntries,
          timeEntries: comp.timeEntries.map((te) =>
            idsFactures.has(te.id) ? { ...te, isBilled: true, invoiceId: doc.id } : te
          ),
          auditLogs: ajouterJournalAuditScelle(
            comp.auditLogs,
            ctx.creerAudit(
              'création',
              'Facture temps projet',
              doc.id,
              doc.number,
              `${saisies.length} saisie(s) facturée(s) pour ${proj.code} (${mode === 'validee' ? 'validée & comptabilisée' : 'brouillon'})`
            )
          ),
        }),
        true
      );
      if (!saveRes.ok) {
        return { ok: false, error: saveRes.error };
      }

      etat.afficherNotification({
        title:
          mode === 'validee'
            ? `Facture ${doc.number} émise et comptabilisée`
            : `Brouillon ${doc.number} créé`,
        description: `${saisies.length} saisie(s) marquée(s) comme facturée(s) pour ${client.name}.`,
        variant: 'succes',
      });
      return { ok: true, invoiceNumber: doc.number, status: statutFinal };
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

      const tauxHoraire = proj.hourlyRateCents;
      const creees: SaisieTemps[] = saisiesValides.map((e) => ({
        id: identifiantSuivantMoteur('te'),
        projectId,
        employeeId,
        date: e.date,
        hours: Math.round(e.hours * 100) / 100,
        hourlyRateCents: tauxHoraire,
        description: e.description.trim() || 'Feuille de temps hebdomadaire',
        isBillable: e.isBillable,
        isBilled: false,
      }));
      const totalHeures = Math.round(creees.reduce((s, e) => s + e.hours, 0) * 100) / 100;
      const saveRes = await ctx.modifierEntrepriseActive((comp) => ({
        ...comp,
        timeEntries: [...creees, ...comp.timeEntries],
        auditLogs: ajouterJournalAuditScelle(
          comp.auditLogs,
          ctx.creerAudit(
            'création',
            'Feuille de temps hebdomadaire',
            proj.id,
            `${proj.code} (${creees.length} jour(s))`,
            `${emp.firstName} ${emp.lastName} · ${totalHeures} h`
          )
        ),
      }));
      if (!saveRes.ok) {
        return { ok: false, error: saveRes.error };
      }
      etat.afficherNotification({
        title: traduire('notifications.feuilleHebdoEnregistree', { heures: totalHeures }),
        description: `${creees.length} saisie(s) enregistrée(s) · ${emp.firstName} ${emp.lastName}`,
        variant: 'succes',
      });
      return { ok: true, createdCount: creees.length };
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
      const saveRes = await ctx.modifierEntrepriseActive((c) => ({
        ...c,
        projects: c.projects.map((p) =>
          p.id === projetId
            ? {
                ...p,
                tasks: [...p.tasks, { ...tache, title: titreNet, id: identifiantSuivantMoteur('pt') }],
              }
            : p
        ),
      }));
      if (!saveRes.ok) {
        return { ok: false, error: saveRes.error };
      }
      ctx.lireEtat().afficherNotification({
        title: traduire('notifications.tacheProjetAjoutee', { titre: titreNet }),
        variant: 'succes',
      });
      return { ok: true };
    },
  };
}
