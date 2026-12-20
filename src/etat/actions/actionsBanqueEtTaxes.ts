// ============================================================================
// ACTIONS BANQUE, RAPPROCHEMENT, MULTI-DEVISES & TAXES — CLAIRLIVRE
// ============================================================================

import { identifiantSuivantMoteur } from '../../moteur/moteurComptable';
import { clientApi } from '../../services/clientApi';
import { verifierAccesFonctionnalite } from '../../services/serviceAbonnement';
import { obtenirDictionnaire, traduire } from '../../traductions';
import type { TauxTaxe } from '../../types/comptabilite';
import type { ContexteActionsMagasin, EtatMagasinApplication } from '../typesMagasin';

type ActionsBanqueEtTaxes = Pick<
  EtatMagasinApplication,
  | 'categoriserTransactionBancaire'
  | 'rapprocherTransactionAvecDocument'
  | 'exclureTransactionBancaire'
  | 'ajouterRegleBancaire'
  | 'basculerPointageTransactionRapprochement'
  | 'mettreAJourSoldeReleveRapprochement'
  | 'finaliserRapprochement'
  | 'rouvrirRapprochement'
  | 'creerVirementBancaire'
  | 'comptabiliserDepotBancaire'
  | 'importerTransactionsBancaires'
  | 'emettreCheque'
  | 'ventilerTransactionBancaire'
  | 'creerRapprochementBancaire'
  | 'mettreAJourTauxChange'
  | 'enregistrerTauxTaxe'
  | 'creerDeclarationTaxe'
  | 'payerDeclarationTaxe'
>;

const timersSoldeReleveRapprochement = new Map<string, ReturnType<typeof setTimeout>>();

export function creerActionsBanqueEtTaxes(ctx: ContexteActionsMagasin): ActionsBanqueEtTaxes {
  return {
    categoriserTransactionBancaire: async (txId, compteId, tauxTaxeId, libelle) => {
      const etat = ctx.lireEtat();
      const notifDict = obtenirDictionnaire().notifications;
      const res = await clientApi.categoriserTransactionBancaireServeur(txId, {
        accountId: compteId,
        taxRateId: tauxTaxeId,
        label: libelle,
      });
      if (!res.ok) {
        const msg = res.error || notifDict.erreurGenerique;
        etat.afficherNotification({
          title: notifDict.categorisationRefusee,
          description: msg,
          variant: 'erreur',
        });
        return { ok: false, error: msg };
      }
      await etat.initialiserDepuisApi();
      etat.afficherNotification({
        title: notifDict.txCategoriseeComptabilisee,
        variant: 'succes',
      });
      return { ok: true };
    },

    rapprocherTransactionAvecDocument: async (txId, typeDoc, docId) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const notifDict = obtenirDictionnaire().notifications;
      const tx = entreprise.bankTransactions.find((t) => t.id === txId);
      if (!tx) return { ok: false, error: notifDict.txIntrouvable };

      if (typeDoc === 'facture') {
        const inv = entreprise.salesDocuments.find((d) => d.id === docId);
        if (!inv) return { ok: false, error: notifDict.factureIntrouvable };
        const ouvert = Math.max(0, inv.totalCents - (inv.withholdingCents || 0) - inv.paidCents);
        const resPay = await etat.enregistrerEncaissementClient({
          id: identifiantSuivantMoteur('cpay'),
          number: `ENC-${tx.date.slice(0, 4)}-${String(entreprise.customerPayments.length + 1).padStart(4, '0')}`,
          customerId: inv.customerId,
          date: tx.date,
          bankAccountId: tx.bankAccountId,
          method: 'virement',
          currency: tx.currency,
          exchangeRate: entreprise.exchangeRates.find((r) => r.currency === tx.currency)?.rateToBase || 1,
          amountCents: Math.abs(tx.amountCents),
          allocations: [
            {
              documentId: inv.id,
              documentNumber: inv.number,
              amountCents: Math.min(Math.abs(tx.amountCents), ouvert),
            },
          ],
          reference: tx.description.slice(0, 24),
          createdAt: new Date().toISOString(),
        });
        if (!resPay.ok) return resPay;

        const resAssoc = await clientApi.associerTransactionBancaireServeur(txId, {
          matchedDocId: inv.id,
          matchedDocType: 'facture',
        });
        if (!resAssoc.ok) {
          const msg = resAssoc.error || notifDict.erreurGenerique;
          etat.afficherNotification({
            title: notifDict.erreurGenerique,
            description: msg,
            variant: 'erreur',
          });
          return { ok: false, error: msg };
        }
        await etat.initialiserDepuisApi();
        return { ok: true };
      } else {
        const bill = entreprise.purchaseDocuments.find((d) => d.id === docId);
        if (!bill) {
          return { ok: false, error: notifDict.factureFournisseurIntrouvable };
        }
        const ouvert = Math.max(0, bill.totalCents - (bill.withholdingCents || 0) - bill.paidCents);
        const resVp = await etat.enregistrerPaiementFournisseur({
          id: identifiantSuivantMoteur('vpay'),
          number: `PFR-${tx.date.slice(0, 4)}-${String(entreprise.vendorPayments.length + 1).padStart(4, '0')}`,
          vendorId: bill.vendorId,
          date: tx.date,
          bankAccountId: tx.bankAccountId,
          method: 'virement',
          currency: tx.currency,
          exchangeRate: entreprise.exchangeRates.find((r) => r.currency === tx.currency)?.rateToBase || 1,
          amountCents: Math.abs(tx.amountCents),
          allocations: [
            {
              documentId: bill.id,
              documentNumber: bill.number,
              amountCents: Math.min(Math.abs(tx.amountCents), ouvert),
            },
          ],
          reference: tx.description.slice(0, 24),
          createdAt: new Date().toISOString(),
        });
        if (!resVp.ok) return resVp;

        const resAssoc = await clientApi.associerTransactionBancaireServeur(txId, {
          matchedDocId: bill.id,
          matchedDocType: 'facture_fournisseur',
        });
        if (!resAssoc.ok) {
          const msg = resAssoc.error || notifDict.erreurGenerique;
          etat.afficherNotification({
            title: notifDict.erreurGenerique,
            description: msg,
            variant: 'erreur',
          });
          return { ok: false, error: msg };
        }
        await etat.initialiserDepuisApi();
        return { ok: true };
      }
    },

    exclureTransactionBancaire: async (txId) => {
      const etat = ctx.lireEtat();
      const notifDict = obtenirDictionnaire().notifications;
      const res = await clientApi.exclureTransactionBancaireServeur(txId);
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
        title: notifDict.txExclueFlux,
        variant: 'info',
      });
      return { ok: true };
    },

    ajouterRegleBancaire: async (regle) => {
      const etat = ctx.lireEtat();
      const notifDict = obtenirDictionnaire().notifications;
      const res = await clientApi.creerRegleBancaireServeur(regle);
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
        title: traduire('notifications.regleCreee', { nom: regle.name }),
        variant: 'succes',
      });
      return { ok: true };
    },

    basculerPointageTransactionRapprochement: async (rapprochementId, txId) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const rec = entreprise.bankReconciliations.find((r) => r.id === rapprochementId);
      if (!rec || rec.status === 'clôturé') return;

      const existe = rec.clearedTransactionIds.includes(txId);
      const nextCleared = existe
        ? rec.clearedTransactionIds.filter((id) => id !== txId)
        : [...rec.clearedTransactionIds, txId];

      ctx.ecrireEtat((s) => {
        const comp = s.workspace.companies[s.workspace.activeCompanyId];
        if (!comp) return s;
        return {
          ...s,
          workspace: {
            ...s.workspace,
            companies: {
              ...s.workspace.companies,
              [s.workspace.activeCompanyId]: {
                ...comp,
                bankReconciliations: comp.bankReconciliations.map((r) =>
                  r.id === rapprochementId ? { ...r, clearedTransactionIds: nextCleared } : r
                ),
              },
            },
          },
        };
      });

      const res = await clientApi.majRapprochementBancaireServeur(rapprochementId, {
        clearedTransactionIds: nextCleared,
      });
      if (!res.ok) {
        await etat.initialiserDepuisApi();
        etat.afficherNotification({
          title: obtenirDictionnaire().notifications.actionImpossible,
          description: res.error || obtenirDictionnaire().notifications.erreurGenerique,
          variant: 'erreur',
        });
      }
    },

    mettreAJourSoldeReleveRapprochement: (rapprochementId, soldeCentimes) => {
      ctx.ecrireEtat((s) => {
        const comp = s.workspace.companies[s.workspace.activeCompanyId];
        if (!comp) return s;
        return {
          ...s,
          workspace: {
            ...s.workspace,
            companies: {
              ...s.workspace.companies,
              [s.workspace.activeCompanyId]: {
                ...comp,
                bankReconciliations: comp.bankReconciliations.map((rec) =>
                  rec.id === rapprochementId && rec.status === 'en_cours'
                    ? { ...rec, statementEndingBalanceCents: soldeCentimes }
                    : rec
                ),
              },
            },
          },
        };
      });

      const precedentTimer = timersSoldeReleveRapprochement.get(rapprochementId);
      if (precedentTimer) {
        clearTimeout(precedentTimer);
      }
      const nouveauTimer = setTimeout(() => {
        timersSoldeReleveRapprochement.delete(rapprochementId);
        void clientApi.majRapprochementBancaireServeur(rapprochementId, {
          statementEndingBalanceCents: soldeCentimes,
        });
      }, 350);
      timersSoldeReleveRapprochement.set(rapprochementId, nouveauTimer);
    },

    finaliserRapprochement: async (rapprochementId) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const notifDict = obtenirDictionnaire().notifications;
      const acces = verifierAccesFonctionnalite(
        entreprise,
        etat.workspace.plans,
        'bankReconciliation'
      );
      if (!acces.allowed) {
        etat.afficherNotification({
          title: notifDict.rapprochementReservePro,
          description: acces.reason,
          variant: 'erreur',
        });
        return { ok: false, error: acces.reason };
      }
      const rec = entreprise.bankReconciliations.find((r) => r.id === rapprochementId);
      if (!rec) return { ok: false, error: notifDict.rapprochementIntrouvable };

      const sommePointees = entreprise.bankTransactions
        .filter((t) => t.bankAccountId === rec.bankAccountId && rec.clearedTransactionIds.includes(t.id))
        .reduce((s, t) => s + t.amountCents, 0);
      const ecart = rec.statementEndingBalanceCents - (rec.openingBalanceCents + sommePointees);
      if (ecart !== 0) {
        return {
          ok: false,
          error: notifDict.ecartDoitEtreNul,
        };
      }

      const timer = timersSoldeReleveRapprochement.get(rapprochementId);
      if (timer) {
        clearTimeout(timer);
        timersSoldeReleveRapprochement.delete(rapprochementId);
      }

      const resMaj = await clientApi.majRapprochementBancaireServeur(rapprochementId, {
        statementEndingBalanceCents: rec.statementEndingBalanceCents,
        clearedTransactionIds: rec.clearedTransactionIds,
      });
      if (!resMaj.ok) {
        const msg = resMaj.error || notifDict.erreurGenerique;
        etat.afficherNotification({
          title: notifDict.actionImpossible,
          description: msg,
          variant: 'erreur',
        });
        return { ok: false, error: msg };
      }

      const resCloture = await clientApi.cloturerRapprochementBancaireServeur(
        rapprochementId,
        rec.clearedTransactionIds
      );
      if (!resCloture.ok) {
        const msg = resCloture.error || notifDict.erreurGenerique;
        etat.afficherNotification({
          title: notifDict.actionImpossible,
          description: msg,
          variant: 'erreur',
        });
        return { ok: false, error: msg };
      }

      await etat.initialiserDepuisApi();
      etat.afficherNotification({
        title: notifDict.rapprochementCloture,
        variant: 'succes',
      });
      return { ok: true };
    },

    rouvrirRapprochement: async (rapprochementId) => {
      const etat = ctx.lireEtat();
      const notifDict = obtenirDictionnaire().notifications;
      const res = await clientApi.rouvrirRapprochementBancaireServeur(rapprochementId);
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
        title: notifDict.rapprochementReouvert,
        variant: 'info',
      });
      return { ok: true };
    },

    creerVirementBancaire: async ({ fromId, toId, amountBaseCents, date, memo }) => {
      const etat = ctx.lireEtat();
      const notifDict = obtenirDictionnaire().notifications;
      if (!fromId || !toId || fromId === toId) {
        return { ok: false, error: notifDict.comptesDistinctsRequis };
      }
      const res = await clientApi.creerVirementBancaireServeur({
        fromId,
        toId,
        amountBaseCents,
        date,
        memo,
      });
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
        title: notifDict.virementInterneEnregistre,
        variant: 'succes',
      });
      return { ok: true };
    },

    comptabiliserDepotBancaire: async ({ targetBankAccountId, date, memo, items }) => {
      const etat = ctx.lireEtat();
      const notifDict = obtenirDictionnaire().notifications;
      const lignesValides = items.filter((it) => it.sourceAccountId && it.amountCents > 0);
      if (lignesValides.length === 0) {
        return { ok: false, error: notifDict.ajouterLigneRemisePos };
      }
      const res = await clientApi.comptabiliserDepotBancaireServeur({
        targetBankAccountId,
        date,
        memo,
        items: lignesValides,
      });
      if (!res.ok) {
        const msg = res.error || notifDict.erreurComptable;
        etat.afficherNotification({
          title: notifDict.depotRefuse,
          description: msg,
          variant: 'erreur',
        });
        return { ok: false, error: msg };
      }
      await etat.initialiserDepuisApi();
      etat.afficherNotification({
        title: traduire('notifications.depotGroupeComptabilise', { ref: res.reference || 'DEP' }),
        description: traduire('notifications.remisesPorteesCredit', {
          count: lignesValides.length,
        }),
        variant: 'succes',
      });
      return { ok: true };
    },

    importerTransactionsBancaires: async (compteBancaireId, transactions) => {
      const etat = ctx.lireEtat();
      const notifDict = obtenirDictionnaire().notifications;
      const res = await clientApi.importerTransactionsBancairesServeur({
        bankAccountId: compteBancaireId,
        transactions,
      });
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
      const count = res.count ?? transactions.length;
      etat.afficherNotification({
        title: traduire('notifications.txImporteesFlux', { count }),
        variant: 'succes',
      });
      return { ok: true, count };
    },

    emettreCheque: async (cheque) => {
      const etat = ctx.lireEtat();
      const notifDict = obtenirDictionnaire().notifications;
      const res = await clientApi.emettreChequeServeur(cheque);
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
        title: traduire('notifications.chequeEmisComptabilise', { num: cheque.checkNumber }),
        variant: 'succes',
      });
      return { ok: true };
    },

    ventilerTransactionBancaire: async ({ txId, splits }) => {
      const etat = ctx.lireEtat();
      const notifDict = obtenirDictionnaire().notifications;
      const res = await clientApi.ventilerTransactionBancaireServeur(txId, splits);
      if (!res.ok) {
        const msg = res.error || notifDict.erreurGenerique;
        etat.afficherNotification({
          title: notifDict.ventilationRefusee,
          description: msg,
          variant: 'erreur',
        });
        return { ok: false, error: msg };
      }
      await etat.initialiserDepuisApi();
      etat.afficherNotification({
        title: traduire('notifications.operationVentilee', { count: splits.length }),
        variant: 'succes',
      });
      return { ok: true };
    },

    creerRapprochementBancaire: async ({ bankAccountId, statementDate, endingBalanceCents }) => {
      const etat = ctx.lireEtat();
      const notifDict = obtenirDictionnaire().notifications;
      const res = await clientApi.creerRapprochementBancaireServeur({
        bankAccountId,
        statementDate,
        endingBalanceCents,
      });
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
        title: traduire('notifications.nouveauRapprochementOuvert', { date: statementDate }),
        variant: 'succes',
      });
      return { ok: true };
    },

    mettreAJourTauxChange: async (devise, tauxVersBase) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const notifDict = obtenirDictionnaire().notifications;
      const acces = verifierAccesFonctionnalite(
        entreprise,
        etat.workspace.plans,
        'multiCurrency'
      );
      if (!acces.allowed) {
        etat.afficherNotification({
          title: notifDict.multiDevisesReservePro,
          description: acces.reason,
          variant: 'erreur',
        });
        return { ok: false, error: acces.reason };
      }
      const res = await clientApi.enregistrerTauxChangeServeur(devise, tauxVersBase);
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
      const deviseBase = ctx.lireEtat().obtenirEntrepriseActive().settings.primaryCurrency;
      etat.afficherNotification({
        title: traduire('notifications.tauxChangeMaj', {
          devise,
          base: deviseBase,
          taux: tauxVersBase,
        }),
        variant: 'succes',
      });
      return { ok: true };
    },

    enregistrerTauxTaxe: async (taxe: TauxTaxe) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const resultat = await clientApi.enregistrerTauxTaxeServeur(taxe, entreprise.accounts);
      if (!resultat.ok || !resultat.taxRate) {
        const message = resultat.error || obtenirDictionnaire().notifications.actionImpossible;
        etat.afficherNotification({
          title: obtenirDictionnaire().notifications.validationRefusee,
          description: message,
          variant: 'erreur',
        });
        return { ok: false, error: message };
      }
      const taxRateEnregistre = resultat.taxRate;
      ctx.ecrireEtat((s) => {
        const comp = s.workspace.companies[s.workspace.activeCompanyId];
        if (!comp) return s;
        const existe = comp.taxRates.some(
          (t) => t.id === taxe.id || t.id === taxRateEnregistre.id
        );
        const taxRatesMaj = existe
          ? comp.taxRates.map((t) =>
              t.id === taxe.id || t.id === taxRateEnregistre.id ? taxRateEnregistre : t
            )
          : [...comp.taxRates, taxRateEnregistre];
        const auditLogsMaj = resultat.auditLog
          ? [resultat.auditLog, ...comp.auditLogs]
          : comp.auditLogs;
        return {
          ...s,
          saveError: null,
          workspace: {
            ...s.workspace,
            companies: {
              ...s.workspace.companies,
              [s.workspace.activeCompanyId]: {
                ...comp,
                taxRates: taxRatesMaj,
                auditLogs: auditLogsMaj,
              },
            },
          },
        };
      });
      await ctx.lireEtat().initialiserDepuisApi();
      ctx.lireEtat().afficherNotification({
        title: traduire('notifications.taxeEnregistree', { nom: taxRateEnregistre.name }),
        variant: 'succes',
      });
      return { ok: true, taxRate: taxRateEnregistre };
    },

    creerDeclarationTaxe: async (dateDebut, dateFin, libelle) => {
      const etat = ctx.lireEtat();
      const notifDict = obtenirDictionnaire().notifications;
      const res = await clientApi.preparerDeclarationTaxeServeur({
        startDate: dateDebut,
        endDate: dateFin,
        periodLabel: libelle,
      });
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
        title: traduire('notifications.declarationPreparee', { libelle }),
        variant: 'succes',
      });
      return { ok: true };
    },

    payerDeclarationTaxe: async (declarationId, compteBancaireId, date) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const notifDict = obtenirDictionnaire().notifications;
      const decl = entreprise.taxDeclarations.find((d) => d.id === declarationId);
      const res = await clientApi.payerDeclarationTaxeServeur(declarationId, {
        bankAccountId: compteBancaireId,
        date,
      });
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
        title: traduire('notifications.declarationPayeeComptabilisee', {
          libelle: decl?.periodLabel || '',
        }),
        variant: 'succes',
      });
      return { ok: true };
    },
  };
}
