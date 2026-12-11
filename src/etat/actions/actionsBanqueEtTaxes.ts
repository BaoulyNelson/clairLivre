// ============================================================================
// ACTIONS BANQUE, RAPPROCHEMENT, MULTI-DEVISES & TAXES — CLAIRLIVRE
// ============================================================================

import { comptabiliserVentilationBancaire } from '../../moteur/moteurAvance';
import {
  ajouterEcritureScellee,
  ajouterJournalAuditScelle,
  calculerSyntheseTaxes,
  comptabiliserVirementBancaire,
  construireEcritureValidee,
  identifiantSuivantMoteur,
} from '../../moteur/moteurComptable';
import type {
  ChequeEmis,
  LigneEcriture,
  RapprochementBancaire,
  TauxTaxe,
  TransactionBancaire,
} from '../../types/comptabilite';
import { clientApi } from '../../services/clientApi';
import { verifierAccesFonctionnalite } from '../../services/serviceAbonnement';
import { obtenirDictionnaire, traduire } from '../../traductions';
import { convertirCentimesVersBase } from '../../utilitaires/monnaie';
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

export function creerActionsBanqueEtTaxes(ctx: ContexteActionsMagasin): ActionsBanqueEtTaxes {
  return {
    categoriserTransactionBancaire: (txId, compteId, tauxTaxeId, libelle) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const tx = entreprise.bankTransactions.find((t) => t.id === txId);
      const banque = tx ? entreprise.bankAccounts.find((b) => b.id === tx.bankAccountId) : undefined;
      const compteCat = entreprise.accounts.find((a) => a.id === compteId);
      if (!tx || !banque || !compteCat) {
        return { ok: false, error: obtenirDictionnaire().notifications.elementBancaireIntrouvable };
      }

      const compteBanqueGl =
        entreprise.accounts.find((a) => a.id === banque.glAccountId) || entreprise.accounts[0];
      const taux = entreprise.exchangeRates.find((r) => r.currency === tx.currency)?.rateToBase || 1;
      const absBaseCentimes = convertirCentimesVersBase(Math.abs(tx.amountCents), taux);
      const tr = tauxTaxeId ? entreprise.taxRates.find((t) => t.id === tauxTaxeId) : undefined;
      const taxeBaseCentimes =
        tr && tr.ratePercent > 0
          ? Math.round((absBaseCentimes * tr.ratePercent) / (100 + tr.ratePercent))
          : 0;
      const netBaseCentimes = absBaseCentimes - taxeBaseCentimes;

      const estEntree = tx.amountCents > 0;
      const lignes: LigneEcriture[] = [];

      if (estEntree) {
        lignes.push({
          id: identifiantSuivantMoteur('jl'),
          accountId: compteBanqueGl.id,
          accountCode: compteBanqueGl.code,
          accountName: compteBanqueGl.name,
          description: libelle || tx.description,
          debitCents: absBaseCentimes,
          creditCents: 0,
          currency: tx.currency,
        });
        lignes.push({
          id: identifiantSuivantMoteur('jl'),
          accountId: compteCat.id,
          accountCode: compteCat.code,
          accountName: compteCat.name,
          description: tx.description,
          debitCents: 0,
          creditCents: netBaseCentimes,
          currency: tx.currency,
        });
        if (taxeBaseCentimes > 0 && tr) {
          const compteTaxe =
            entreprise.accounts.find((a) => a.id === tr.collectedAccountId) || entreprise.accounts[0];
          lignes.push({
            id: identifiantSuivantMoteur('jl'),
            accountId: compteTaxe.id,
            accountCode: compteTaxe.code,
            accountName: compteTaxe.name,
            description: `${tr.name} — ${tx.description}`,
            debitCents: 0,
            creditCents: taxeBaseCentimes,
            currency: tx.currency,
          });
        }
      } else {
        lignes.push({
          id: identifiantSuivantMoteur('jl'),
          accountId: compteCat.id,
          accountCode: compteCat.code,
          accountName: compteCat.name,
          description: libelle || tx.description,
          debitCents: netBaseCentimes,
          creditCents: 0,
          currency: tx.currency,
        });
        if (taxeBaseCentimes > 0 && tr) {
          const compteTaxe =
            entreprise.accounts.find((a) => a.id === tr.deductibleAccountId) || entreprise.accounts[0];
          lignes.push({
            id: identifiantSuivantMoteur('jl'),
            accountId: compteTaxe.id,
            accountCode: compteTaxe.code,
            accountName: compteTaxe.name,
            description: `${tr.name} — ${tx.description}`,
            debitCents: taxeBaseCentimes,
            creditCents: 0,
            currency: tx.currency,
          });
        }
        lignes.push({
          id: identifiantSuivantMoteur('jl'),
          accountId: compteBanqueGl.id,
          accountCode: compteBanqueGl.code,
          accountName: compteBanqueGl.name,
          description: tx.description,
          debitCents: 0,
          creditCents: absBaseCentimes,
          currency: tx.currency,
        });
      }

      try {
        const je = construireEcritureValidee({
          entryNumber: `BQ-${tx.date.slice(0, 4)}-${String(entreprise.journalEntries.length + 1).padStart(4, '0')}`,
          date: tx.date,
          journal: 'BQ',
          reference: tx.reference || tx.id.slice(-6).toUpperCase(),
          memo: `Catégorisation bancaire : ${tx.description}`,
          lines: lignes,
          sourceType: 'depense',
          sourceId: tx.id,
          createdBy: etat.currentUserName,
          periods: entreprise.fiscalPeriods,
        });

        ctx.modifierEntrepriseActive((comp) => ({
          ...comp,
          bankTransactions: comp.bankTransactions.map((t) =>
            t.id === txId
              ? {
                  ...t,
                  status: 'catégorisée',
                  categoryAccountId: compteId,
                  taxRateId: tauxTaxeId,
                  journalEntryId: je.id,
                }
              : t
          ),
          journalEntries: ajouterEcritureScellee(comp.journalEntries, je),
          auditLogs: ajouterJournalAuditScelle(
            comp.auditLogs,
            ctx.creerAudit(
              'validation',
              'Transaction bancaire',
              tx.id,
              tx.description,
              `Catégorisée sur ${compteCat.code} ${compteCat.name}`
            )
          ),
        }), true);

        etat.afficherNotification({
          title: obtenirDictionnaire().notifications.txCategoriseeComptabilisee,
          variant: 'succes',
          canUndo: true,
        });
        return { ok: true };
      } catch (err) {
        const notifDict = obtenirDictionnaire().notifications;
        const msg = err instanceof Error ? err.message : notifDict.erreurGenerique;
        etat.afficherNotification({
          title: notifDict.categorisationRefusee,
          description: msg,
          variant: 'erreur',
        });
        return { ok: false, error: msg };
      }
    },

    rapprocherTransactionAvecDocument: async (txId, typeDoc, docId) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const tx = entreprise.bankTransactions.find((t) => t.id === txId);
      if (!tx) return { ok: false, error: obtenirDictionnaire().notifications.txIntrouvable };

      if (typeDoc === 'facture') {
        const inv = entreprise.salesDocuments.find((d) => d.id === docId);
        if (!inv) return { ok: false, error: obtenirDictionnaire().notifications.factureIntrouvable };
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
        ctx.modifierEntrepriseActive((comp) => ({
          ...comp,
          bankTransactions: comp.bankTransactions.map((t) =>
            t.id === txId
              ? { ...t, status: 'catégorisée', matchedDocId: inv.id, matchedDocType: 'facture' }
              : t
          ),
        }));
        return { ok: true };
      } else {
        const bill = entreprise.purchaseDocuments.find((d) => d.id === docId);
        if (!bill) {
          return { ok: false, error: obtenirDictionnaire().notifications.factureFournisseurIntrouvable };
        }
        const ouvert = Math.max(0, bill.totalCents - (bill.withholdingCents || 0) - bill.paidCents);
        const resVp = etat.enregistrerPaiementFournisseur({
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
        ctx.modifierEntrepriseActive((comp) => ({
          ...comp,
          bankTransactions: comp.bankTransactions.map((t) =>
            t.id === txId
              ? {
                  ...t,
                  status: 'catégorisée',
                  matchedDocId: bill.id,
                  matchedDocType: 'facture_fournisseur',
                }
              : t
          ),
        }));
        return { ok: true };
      }
    },

    exclureTransactionBancaire: (txId) => {
      ctx.modifierEntrepriseActive(
        (c) => ({
          ...c,
          bankTransactions: c.bankTransactions.map((t) =>
            t.id === txId ? { ...t, status: 'exclue' } : t
          ),
        }),
        true
      );
      ctx.lireEtat().afficherNotification({
        title: obtenirDictionnaire().notifications.txExclueFlux,
        variant: 'info',
        canUndo: true,
      });
    },

    ajouterRegleBancaire: (regle) => {
      ctx.modifierEntrepriseActive((c) => ({
        ...c,
        bankRules: [regle, ...c.bankRules],
      }));
      ctx.lireEtat().afficherNotification({
        title: traduire('notifications.regleCreee', { nom: regle.name }),
        variant: 'succes',
      });
    },

    basculerPointageTransactionRapprochement: (rapprochementId, txId) => {
      ctx.modifierEntrepriseActive((c) => ({
        ...c,
        bankReconciliations: c.bankReconciliations.map((rec) => {
          if (rec.id !== rapprochementId || rec.status === 'clôturé') return rec;
          const existe = rec.clearedTransactionIds.includes(txId);
          return {
            ...rec,
            clearedTransactionIds: existe
              ? rec.clearedTransactionIds.filter((id) => id !== txId)
              : [...rec.clearedTransactionIds, txId],
          };
        }),
      }));
    },

    mettreAJourSoldeReleveRapprochement: (rapprochementId, soldeCentimes) => {
      ctx.modifierEntrepriseActive((c) => ({
        ...c,
        bankReconciliations: c.bankReconciliations.map((rec) =>
          rec.id === rapprochementId && rec.status === 'en_cours'
            ? { ...rec, statementEndingBalanceCents: soldeCentimes }
            : rec
        ),
      }));
    },

    finaliserRapprochement: (rapprochementId) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const acces = verifierAccesFonctionnalite(
        entreprise,
        etat.workspace.plans,
        'bankReconciliation'
      );
      if (!acces.allowed) {
        etat.afficherNotification({
          title: obtenirDictionnaire().notifications.rapprochementReservePro,
          description: acces.reason,
          variant: 'erreur',
        });
        return { ok: false, error: acces.reason };
      }
      const rec = entreprise.bankReconciliations.find((r) => r.id === rapprochementId);
      if (!rec) return { ok: false, error: obtenirDictionnaire().notifications.rapprochementIntrouvable };

      const sommePointees = entreprise.bankTransactions
        .filter((t) => t.bankAccountId === rec.bankAccountId && rec.clearedTransactionIds.includes(t.id))
        .reduce((s, t) => s + t.amountCents, 0);
      const ecart = rec.statementEndingBalanceCents - (rec.openingBalanceCents + sommePointees);
      if (ecart !== 0) {
        return {
          ok: false,
          error: obtenirDictionnaire().notifications.ecartDoitEtreNul,
        };
      }

      const ensemblePointees = new Set(rec.clearedTransactionIds);
      ctx.modifierEntrepriseActive((comp) => ({
        ...comp,
        bankReconciliations: comp.bankReconciliations.map((r) =>
          r.id === rapprochementId
            ? {
                ...r,
                status: 'clôturé',
                closedAt: new Date().toISOString(),
                closedBy: etat.currentUserName,
              }
            : r
        ),
        bankTransactions: comp.bankTransactions.map((t) =>
          ensemblePointees.has(t.id) ? { ...t, status: 'rapprochée', reconciliationId: rapprochementId } : t
        ),
        auditLogs: ajouterJournalAuditScelle(
          comp.auditLogs,
          ctx.creerAudit(
            'validation',
            'Rapprochement bancaire',
            rec.id,
            `Relevé ${rec.statementDate}`,
            'Clôturé avec écart 0,00'
          )
        ),
      }), true);
      etat.afficherNotification({
        title: obtenirDictionnaire().notifications.rapprochementCloture,
        variant: 'succes',
      });
      return { ok: true };
    },

    rouvrirRapprochement: (rapprochementId) => {
      ctx.modifierEntrepriseActive(
        (c) => ({
          ...c,
          bankReconciliations: c.bankReconciliations.map((r) =>
            r.id === rapprochementId ? { ...r, status: 'en_cours', closedAt: undefined } : r
          ),
          bankTransactions: c.bankTransactions.map((t) =>
            t.reconciliationId === rapprochementId
              ? { ...t, status: 'catégorisée', reconciliationId: undefined }
              : t
          ),
        }),
        true
      );
      ctx.lireEtat().afficherNotification({
        title: obtenirDictionnaire().notifications.rapprochementReouvert,
        variant: 'info',
        canUndo: true,
      });
    },

    creerVirementBancaire: ({ fromId, toId, amountBaseCents, date, memo }) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const compteSource = entreprise.bankAccounts.find((b) => b.id === fromId);
      const compteCible = entreprise.bankAccounts.find((b) => b.id === toId);
      if (!compteSource || !compteCible || fromId === toId) {
        return { ok: false, error: obtenirDictionnaire().notifications.comptesDistinctsRequis };
      }
      try {
        const ref = `VIR-${String(entreprise.journalEntries.length + 1).padStart(4, '0')}`;
        const je = comptabiliserVirementBancaire({
          fromAccount: compteSource,
          toAccount: compteCible,
          amountBaseCents,
          date,
          reference: ref,
          memo,
          accounts: entreprise.accounts,
          periods: entreprise.fiscalPeriods,
          entryNumber: `BQ-${date.slice(0, 4)}-${String(entreprise.journalEntries.length + 1).padStart(4, '0')}`,
          createdBy: etat.currentUserName,
        });
        ctx.modifierEntrepriseActive((comp) => ({
          ...comp,
          journalEntries: ajouterEcritureScellee(comp.journalEntries, je),
          bankTransactions: [
            {
              id: identifiantSuivantMoteur('bt'),
              bankAccountId: compteSource.id,
              date,
              description: `Virement vers ${compteCible.name}`,
              payeeName: compteCible.name,
              amountCents: -amountBaseCents,
              currency: compteSource.currency,
              status: 'catégorisée',
              journalEntryId: je.id,
              reference: ref,
            },
            {
              id: identifiantSuivantMoteur('bt'),
              bankAccountId: compteCible.id,
              date,
              description: `Virement depuis ${compteSource.name}`,
              payeeName: compteSource.name,
              amountCents: amountBaseCents,
              currency: compteCible.currency,
              status: 'catégorisée',
              journalEntryId: je.id,
              reference: ref,
            },
            ...comp.bankTransactions,
          ],
          auditLogs: ajouterJournalAuditScelle(
            comp.auditLogs,
            ctx.creerAudit('création', 'Virement interne', je.id, ref, memo)
          ),
        }), true);
        etat.afficherNotification({
          title: obtenirDictionnaire().notifications.virementInterneEnregistre,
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

    comptabiliserDepotBancaire: ({ targetBankAccountId, date, memo, items }) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const banqueCible = entreprise.bankAccounts.find((b) => b.id === targetBankAccountId);
      if (!banqueCible) {
        return { ok: false, error: obtenirDictionnaire().notifications.banqueDestIntrouvable };
      }

      const lignesValides = items.filter((it) => it.sourceAccountId && it.amountCents > 0);
      if (lignesValides.length === 0) {
        return { ok: false, error: obtenirDictionnaire().notifications.ajouterLigneRemisePos };
      }

      const taux =
        entreprise.exchangeRates.find((r) => r.currency === banqueCible.currency)?.rateToBase || 1;
      const totalForeignCents = lignesValides.reduce((s, it) => s + it.amountCents, 0);
      const totalBaseCents = convertirCentimesVersBase(totalForeignCents, taux);
      const compteBanqueGl =
        entreprise.accounts.find((a) => a.id === banqueCible.glAccountId) || entreprise.accounts[0];

      const lignesCredit: LigneEcriture[] = lignesValides.map((it) => {
        const acc = entreprise.accounts.find((a) => a.id === it.sourceAccountId) || entreprise.accounts[0];
        return {
          id: identifiantSuivantMoteur('jl'),
          accountId: acc.id,
          accountCode: acc.code,
          accountName: acc.name,
          description: it.description || 'Remise en dépôt groupé',
          debitCents: 0,
          creditCents: convertirCentimesVersBase(it.amountCents, taux),
          currency: banqueCible.currency,
        };
      });

      // Ajustement éventuel d'arrondi multi-devises pour équilibre exact Débit === Crédit
      const sumCredit = lignesCredit.reduce((s, l) => s + l.creditCents, 0);
      if (sumCredit !== totalBaseCents && lignesCredit.length > 0) {
        lignesCredit[0] = {
          ...lignesCredit[0],
          creditCents: lignesCredit[0].creditCents + (totalBaseCents - sumCredit),
        };
      }

      const ref = `DEP-${String(entreprise.journalEntries.length + 1).padStart(4, '0')}`;
      try {
        const je = construireEcritureValidee({
          entryNumber: `BQ-${date.slice(0, 4)}-${String(entreprise.journalEntries.length + 1).padStart(4, '0')}`,
          date,
          journal: 'BQ',
          reference: ref,
          memo: memo || `Dépôt bancaire groupé (${lignesValides.length} remise(s))`,
          lines: [
            {
              id: identifiantSuivantMoteur('jl'),
              accountId: compteBanqueGl.id,
              accountCode: compteBanqueGl.code,
              accountName: compteBanqueGl.name,
              description: memo || `Dépôt groupé sur ${banqueCible.name}`,
              debitCents: totalBaseCents,
              creditCents: 0,
              currency: banqueCible.currency,
            },
            ...lignesCredit,
          ],
          sourceType: 'depot_bancaire',
          createdBy: etat.currentUserName,
          periods: entreprise.fiscalPeriods,
        });

        const txsSup: TransactionBancaire[] = [
          {
            id: identifiantSuivantMoteur('bt'),
            bankAccountId: banqueCible.id,
            date,
            description: memo || `Dépôt bancaire groupé (${lignesValides.length} effets)`,
            payeeName: 'Remise groupée',
            amountCents: totalForeignCents,
            currency: banqueCible.currency,
            status: 'catégorisée',
            journalEntryId: je.id,
            reference: ref,
          },
        ];

        // Si une ligne source correspond à un autre compte de trésorerie (ex. Caisse 1130), tracer la sortie
        lignesValides.forEach((it) => {
          const sourceBank = entreprise.bankAccounts.find(
            (b) => b.glAccountId === it.sourceAccountId && b.id !== banqueCible.id
          );
          if (sourceBank) {
            txsSup.push({
              id: identifiantSuivantMoteur('bt'),
              bankAccountId: sourceBank.id,
              date,
              description: `Remise vers ${banqueCible.name} (${ref})`,
              payeeName: banqueCible.name,
              amountCents: -it.amountCents,
              currency: sourceBank.currency,
              status: 'catégorisée',
              journalEntryId: je.id,
              reference: ref,
            });
          }
        });

        ctx.modifierEntrepriseActive((comp) => ({
          ...comp,
          journalEntries: ajouterEcritureScellee(comp.journalEntries, je),
          bankTransactions: [...txsSup, ...comp.bankTransactions],
          auditLogs: ajouterJournalAuditScelle(
            comp.auditLogs,
            ctx.creerAudit(
              'création',
              'Dépôt bancaire groupé',
              je.id,
              ref,
              `${banqueCible.name} · ${lignesValides.length} lignes`
            )
          ),
        }), true);

        etat.afficherNotification({
          title: traduire('notifications.depotGroupeComptabilise', { ref }),
          description: traduire('notifications.remisesPorteesCredit', {
            count: lignesValides.length,
          }),
          variant: 'succes',
          canUndo: true,
        });
        return { ok: true };
      } catch (err) {
        const notifDict = obtenirDictionnaire().notifications;
        const msg = err instanceof Error ? err.message : notifDict.erreurComptable;
        etat.afficherNotification({
          title: notifDict.depotRefuse,
          description: msg,
          variant: 'erreur',
        });
        return { ok: false, error: msg };
      }
    },

    importerTransactionsBancaires: (compteBancaireId, transactions) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const banque = entreprise.bankAccounts.find((b) => b.id === compteBancaireId);
      if (!banque) return;
      const nouvellesTxs: TransactionBancaire[] = transactions.map((t) => {
        const regleAssociee = entreprise.bankRules.find(
          (r) => r.isActive && t.description.toUpperCase().includes(r.matchValue.toUpperCase())
        );
        return {
          ...t,
          id: identifiantSuivantMoteur('bt_imp'),
          bankAccountId: compteBancaireId,
          status: 'à_catégoriser',
          suggestedAccountId: regleAssociee?.assignAccountId || t.suggestedAccountId,
          suggestedTaxRateId: regleAssociee?.assignTaxRateId || t.suggestedTaxRateId,
        };
      });
      ctx.modifierEntrepriseActive((comp) => ({
        ...comp,
        bankTransactions: [...nouvellesTxs, ...comp.bankTransactions],
        auditLogs: ajouterJournalAuditScelle(
          comp.auditLogs,
          ctx.creerAudit(
            'création',
            'Import bancaire',
            compteBancaireId,
            `${nouvellesTxs.length} lignes importées`
          )
        ),
      }));
      etat.afficherNotification({
        title: traduire('notifications.txImporteesFlux', { count: nouvellesTxs.length }),
        variant: 'succes',
      });
    },

    emettreCheque: (cheque) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const banque = entreprise.bankAccounts.find((b) => b.id === cheque.bankAccountId);
      if (!banque) {
        return { ok: false, error: obtenirDictionnaire().notifications.compteBancaireIntrouvable };
      }
      const compteBanqueGl =
        entreprise.accounts.find((a) => a.id === banque.glAccountId) || entreprise.accounts[0];
      const compteCible = cheque.vendorId
        ? entreprise.accounts.find((a) => a.code === '2100')!
        : entreprise.accounts.find((a) => a.code === '6200') || entreprise.accounts[0];

      try {
        const je = construireEcritureValidee({
          entryNumber: `BQ-${cheque.date.slice(0, 4)}-${String(entreprise.journalEntries.length + 1).padStart(4, '0')}`,
          date: cheque.date,
          journal: 'BQ',
          reference: `CHQ-${cheque.checkNumber}`,
          memo: `Chèque N° ${cheque.checkNumber} — ${cheque.payeeName}`,
          lines: [
            {
              id: identifiantSuivantMoteur('jl'),
              accountId: compteCible.id,
              accountCode: compteCible.code,
              accountName: compteCible.name,
              description: cheque.memo,
              debitCents: cheque.amountCents,
              creditCents: 0,
              currency: banque.currency,
            },
            {
              id: identifiantSuivantMoteur('jl'),
              accountId: compteBanqueGl.id,
              accountCode: compteBanqueGl.code,
              accountName: compteBanqueGl.name,
              description: `Chèque N° ${cheque.checkNumber}`,
              debitCents: 0,
              creditCents: cheque.amountCents,
              currency: banque.currency,
            },
          ],
          sourceType: 'depense',
          createdBy: etat.currentUserName,
          periods: entreprise.fiscalPeriods,
        });
        const chequeComplet: ChequeEmis = {
          ...cheque,
          id: identifiantSuivantMoteur('chk'),
          status: 'émis',
          journalEntryId: je.id,
        };
        ctx.modifierEntrepriseActive((comp) => ({
          ...comp,
          checks: [chequeComplet, ...comp.checks],
          journalEntries: ajouterEcritureScellee(comp.journalEntries, je),
          auditLogs: ajouterJournalAuditScelle(
            comp.auditLogs,
            ctx.creerAudit('création', 'Chèque', chequeComplet.id, `CHQ-${chequeComplet.checkNumber}`, cheque.payeeName)
          ),
        }), true);
        etat.afficherNotification({
          title: traduire('notifications.chequeEmisComptabilise', { num: cheque.checkNumber }),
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

    ventilerTransactionBancaire: ({ txId, splits }) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const tx = entreprise.bankTransactions.find((t) => t.id === txId);
      if (!tx) {
        return { ok: false, error: obtenirDictionnaire().notifications.operationBancaireIntrouvable };
      }
      const compteBanque = entreprise.bankAccounts.find((b) => b.id === tx.bankAccountId);
      if (!compteBanque) {
        return { ok: false, error: obtenirDictionnaire().notifications.compteBancaireIntrouvable };
      }
      const taux = entreprise.exchangeRates.find((r) => r.currency === tx.currency)?.rateToBase || 1;
      try {
        const je = comptabiliserVentilationBancaire({
          tx,
          bankAccount: compteBanque,
          splits,
          accounts: entreprise.accounts,
          taxRates: entreprise.taxRates,
          exchangeRate: taux,
          periods: entreprise.fiscalPeriods,
          entryNumber: `BQ-${tx.date.slice(0, 4)}-${String(entreprise.journalEntries.length + 1).padStart(4, '0')}`,
          createdBy: etat.currentUserName,
        });
        ctx.modifierEntrepriseActive((comp) => ({
          ...comp,
          bankTransactions: comp.bankTransactions.map((t) =>
            t.id === txId
              ? {
                  ...t,
                  status: 'catégorisée',
                  categoryAccountId: splits[0].accountId,
                  journalEntryId: je.id,
                }
              : t
          ),
          journalEntries: ajouterEcritureScellee(comp.journalEntries, je),
          auditLogs: ajouterJournalAuditScelle(
            comp.auditLogs,
            ctx.creerAudit('validation', 'Ventilation bancaire', tx.id, tx.description, `${splits.length} lignes`)
          ),
        }), true);
        etat.afficherNotification({
          title: traduire('notifications.operationVentilee', { count: splits.length }),
          variant: 'succes',
          canUndo: true,
        });
        return { ok: true };
      } catch (err) {
        const notifDict = obtenirDictionnaire().notifications;
        const msg = err instanceof Error ? err.message : notifDict.erreurGenerique;
        etat.afficherNotification({
          title: notifDict.ventilationRefusee,
          description: msg,
          variant: 'erreur',
        });
        return { ok: false, error: msg };
      }
    },

    creerRapprochementBancaire: ({ bankAccountId, statementDate, endingBalanceCents }) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const recPrecedent = [...entreprise.bankReconciliations]
        .filter((r) => r.bankAccountId === bankAccountId && r.status === 'clôturé')
        .sort((a, b) => b.statementDate.localeCompare(a.statementDate))[0];
      const banque = entreprise.bankAccounts.find((b) => b.id === bankAccountId);
      const rec: RapprochementBancaire = {
        id: identifiantSuivantMoteur('rec'),
        bankAccountId,
        statementDate,
        openingBalanceCents: recPrecedent
          ? recPrecedent.statementEndingBalanceCents
          : banque?.openingBalanceCents || 0,
        statementEndingBalanceCents: endingBalanceCents,
        clearedTransactionIds: [],
        status: 'en_cours',
      };
      ctx.modifierEntrepriseActive((comp) => ({
        ...comp,
        bankReconciliations: [rec, ...comp.bankReconciliations],
      }));
      etat.afficherNotification({
        title: traduire('notifications.nouveauRapprochementOuvert', { date: statementDate }),
        variant: 'succes',
      });
    },

    mettreAJourTauxChange: (devise, tauxVersBase) => {
      const etat = ctx.lireEtat();
      const acces = verifierAccesFonctionnalite(
        etat.obtenirEntrepriseActive(),
        etat.workspace.plans,
        'multiCurrency'
      );
      if (!acces.allowed) {
        etat.afficherNotification({
          title: obtenirDictionnaire().notifications.multiDevisesReservePro,
          description: acces.reason,
          variant: 'erreur',
        });
        return;
      }
      ctx.modifierEntrepriseActive((c) => ({
        ...c,
        exchangeRates: c.exchangeRates.map((r) =>
          r.currency === devise ? { ...r, rateToBase: tauxVersBase, updatedAt: '2026-11-22' } : r
        ),
      }));
      const deviseBase = etat.obtenirEntrepriseActive().settings.primaryCurrency;
      etat.afficherNotification({
        title: traduire('notifications.tauxChangeMaj', {
          devise,
          base: deviseBase,
          taux: tauxVersBase,
        }),
        variant: 'succes',
      });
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
      ctx.lireEtat().afficherNotification({
        title: traduire('notifications.taxeEnregistree', { nom: taxRateEnregistre.name }),
        variant: 'succes',
      });
      return { ok: true, taxRate: taxRateEnregistre };
    },

    creerDeclarationTaxe: (dateDebut, dateFin, libelle) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const synthese = calculerSyntheseTaxes({
        salesDocuments: entreprise.salesDocuments,
        purchaseDocuments: entreprise.purchaseDocuments,
        startDate: dateDebut,
        endDate: dateFin,
      });

      const netAPayerCentimes = Math.max(0, synthese.netTcaPayableCents);
      ctx.modifierEntrepriseActive((comp) => ({
        ...comp,
        taxDeclarations: [
          {
            id: identifiantSuivantMoteur('td'),
            periodLabel: libelle,
            startDate: dateDebut,
            endDate: dateFin,
            dueDate: '2026-12-15',
            taxableSalesCents: synthese.taxableSalesCents,
            tcaCollectedCents: synthese.tcaCollectedCents,
            taxablePurchasesCents: synthese.taxablePurchasesCents,
            tcaDeductibleCents: synthese.tcaDeductibleCents,
            withholdingCents: synthese.withholdingCollectedCents,
            acomptesVersesCents: synthese.withholdingPaidCents,
            netPayableCents: netAPayerCentimes,
            status: 'préparée',
          },
          ...comp.taxDeclarations,
        ],
        auditLogs: ajouterJournalAuditScelle(
          comp.auditLogs,
          ctx.creerAudit('création', 'Déclaration fiscale', libelle, libelle, `Net à payer : ${netAPayerCentimes} cts`)
        ),
      }));
      etat.afficherNotification({
        title: traduire('notifications.declarationPreparee', { libelle }),
        variant: 'succes',
      });
    },

    payerDeclarationTaxe: (declarationId, compteBancaireId, date) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const decl = entreprise.taxDeclarations.find((d) => d.id === declarationId);
      const banque = entreprise.bankAccounts.find((b) => b.id === compteBancaireId);
      if (!decl || !banque) {
        return { ok: false, error: obtenirDictionnaire().notifications.declOuBanqueIntrouvable };
      }

      const compteTcaCol = entreprise.accounts.find((a) => a.code === '2410')!;
      const compteTcaDed = entreprise.accounts.find((a) => a.code === '1410')!;
      const compteRetenue = entreprise.accounts.find((a) => a.code === '2420')!;
      const compteBanqueGl = entreprise.accounts.find((a) => a.id === banque.glAccountId)!;

      const deviseBase = entreprise.settings.primaryCurrency;
      const libelleTaxe = entreprise.settings.indirectTaxLabel || 'Taxe';
      const autoriteFiscale = entreprise.settings.taxAuthorityName || 'Administration fiscale';

      const lignes: LigneEcriture[] = [];
      if (decl.tcaCollectedCents > 0) {
        lignes.push({
          id: identifiantSuivantMoteur('jl'),
          accountId: compteTcaCol.id,
          accountCode: compteTcaCol.code,
          accountName: compteTcaCol.name,
          description: `Solde ${libelleTaxe} collectée — ${decl.periodLabel}`,
          debitCents: decl.tcaCollectedCents,
          creditCents: 0,
          currency: deviseBase,
        });
      }
      if (decl.withholdingCents > 0) {
        lignes.push({
          id: identifiantSuivantMoteur('jl'),
          accountId: compteRetenue.id,
          accountCode: compteRetenue.code,
          accountName: compteRetenue.name,
          description: `Retenues reversées — ${decl.periodLabel}`,
          debitCents: decl.withholdingCents,
          creditCents: 0,
          currency: deviseBase,
        });
      }
      if (decl.tcaDeductibleCents > 0) {
        lignes.push({
          id: identifiantSuivantMoteur('jl'),
          accountId: compteTcaDed.id,
          accountCode: compteTcaDed.code,
          accountName: compteTcaDed.name,
          description: `Imputation ${libelleTaxe} déductible — ${decl.periodLabel}`,
          debitCents: 0,
          creditCents: decl.tcaDeductibleCents,
          currency: deviseBase,
        });
      }
      const sortieTresorerie = decl.tcaCollectedCents + decl.withholdingCents - decl.tcaDeductibleCents;
      if (sortieTresorerie > 0) {
        lignes.push({
          id: identifiantSuivantMoteur('jl'),
          accountId: compteBanqueGl.id,
          accountCode: compteBanqueGl.code,
          accountName: compteBanqueGl.name,
          description: `Paiement ${autoriteFiscale} — ${decl.periodLabel}`,
          debitCents: 0,
          creditCents: sortieTresorerie,
          currency: deviseBase,
        });
      }

      try {
        const prefixeRef = autoriteFiscale.replace(/[^A-Za-z0-9]/g, '').slice(0, 8).toUpperCase() || 'TAX';
        const je = construireEcritureValidee({
          entryNumber: `OD-TAX-${String(entreprise.journalEntries.length + 1).padStart(4, '0')}`,
          date,
          journal: 'OD',
          reference: `${prefixeRef}-${decl.periodLabel}`,
          memo: `Règlement déclaration fiscale ${decl.periodLabel} (${autoriteFiscale})`,
          lines: lignes,
          sourceType: 'declaration_taxe',
          sourceId: decl.id,
          createdBy: etat.currentUserName,
          periods: entreprise.fiscalPeriods,
        });
        ctx.modifierEntrepriseActive((comp) => ({
          ...comp,
          taxDeclarations: comp.taxDeclarations.map((d) =>
            d.id === declarationId
              ? { ...d, status: 'payée', filedAt: date, paidAt: date, journalEntryId: je.id }
              : d
          ),
          journalEntries: ajouterEcritureScellee(comp.journalEntries, je),
          auditLogs: ajouterJournalAuditScelle(
            comp.auditLogs,
            ctx.creerAudit('validation', 'Déclaration fiscale', decl.id, decl.periodLabel, 'Déclarée et payée')
          ),
        }), true);
        etat.afficherNotification({
          title: traduire('notifications.declarationPayeeComptabilisee', {
            libelle: decl.periodLabel,
          }),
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
  };
}
