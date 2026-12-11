// ============================================================================
// ACTIONS VENTES, CLIENTS, ENCAISSEMENTS & FACTURATION — CLAIRLIVRE
// ============================================================================

import { avancerDateRecurrente, comptabiliserImputationAcompte } from '../../moteur/moteurAvance';
import {
  ajouterEcritureScellee,
  ajouterJournalAuditScelle,
  comptabiliserEncaissementClient,
  construireEcritureValidee,
  creerEcritureExtourne,
  identifiantSuivantMoteur,
} from '../../moteur/moteurComptable';
import type { ResultatSauvegardeApi } from '../../services/serviceDonnees';
import { clientApi } from '../../services/clientApi';
import type {
  DocumentVente,
  StatutDocumentVente,
  TransactionBancaire,
} from '../../types/comptabilite';
import { convertirCentimesVersBase, pourcentageDeCentimes } from '../../utilitaires/monnaie';
import { obtenirDictionnaire, traduire } from '../../traductions';
import type { ContexteActionsMagasin, EtatMagasinApplication } from '../typesMagasin';

export async function notifierApresSauvegardeReussie(
  sauvegarde: Promise<ResultatSauvegardeApi>,
  notifierSucces: () => void
): Promise<ResultatSauvegardeApi> {
  const resultat = await sauvegarde;
  if (resultat.ok) notifierSucces();
  return resultat;
}

type ActionsVentes = Pick<
  EtatMagasinApplication,
  | 'enregistrerClient'
  | 'enregistrerProduit'
  | 'enregistrerDocumentVente'
  | 'mettreAJourStatutDocumentVente'
  | 'convertirDevisEnFacture'
  | 'radierCreanceIrrecouvrable'
  | 'enregistrerEncaissementClient'
  | 'enregistrerRecuVenteImmediat'
  | 'imputerAvoirSurFacture'
  | 'imputerAcompteSurFacture'
  | 'comptabiliserLotFacturesVente'
  | 'enregistrerRemboursementClient'
  | 'enregistrerOpportuniteCrm'
  | 'convertirOpportuniteEnDevis'
  | 'enregistrerContratClient'
  | 'ajouterAvisClient'
  | 'basculerPublicationAvisClient'
>;

export function creerActionsVentes(ctx: ContexteActionsMagasin): ActionsVentes {
  return {
    enregistrerClient: (client) =>
      notifierApresSauvegardeReussie(
        ctx.modifierEntrepriseActive((entreprise) => {
          const existe = entreprise.customers.some((x) => x.id === client.id);
          return {
            ...entreprise,
            customers: existe
              ? entreprise.customers.map((x) => (x.id === client.id ? client : x))
              : [client, ...entreprise.customers],
            auditLogs: ajouterJournalAuditScelle(
              entreprise.auditLogs,
              ctx.creerAudit(existe ? 'modification' : 'création', 'Client', client.id, client.name)
            ),
          };
        }),
        () =>
          ctx.lireEtat().afficherNotification({
            title: traduire('notifications.clientEnregistre', { nom: client.name }),
            variant: 'succes',
          })
      ),

    enregistrerProduit: (produit) =>
      notifierApresSauvegardeReussie(
        ctx.modifierEntrepriseActive((entreprise) => {
          const existe = entreprise.products.some((x) => x.id === produit.id);
          return {
            ...entreprise,
            products: existe
              ? entreprise.products.map((x) => (x.id === produit.id ? produit : x))
              : [produit, ...entreprise.products],
            auditLogs: ajouterJournalAuditScelle(
              entreprise.auditLogs,
              ctx.creerAudit(
                existe ? 'modification' : 'création',
                'Produit/Service',
                produit.id,
                produit.name
              )
            ),
          };
        }),
        () =>
          ctx.lireEtat().afficherNotification({
            title: traduire('notifications.produitEnregistre', { nom: produit.name }),
            variant: 'succes',
          })
      ),

    enregistrerDocumentVente: async (doc, validerEtComptabiliser) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const client = entreprise.customers.find((cu) => cu.id === doc.customerId);
      if (!client) return { ok: false, error: obtenirDictionnaire().notifications.clientIntrouvable };

      try {
        const doitComptabiliser =
          validerEtComptabiliser &&
          (doc.type === 'facture' || doc.type === 'note_credit' || doc.type === 'recu_vente');

        const docAEnregistrer: DocumentVente = {
          ...doc,
          journalEntryId: doc.journalEntryId,
          sentAt: doc.status === 'envoyée' ? new Date().toISOString() : doc.sentAt,
        };

        const resultatServeur = await clientApi.creerDocumentVenteServeur({
          id: docAEnregistrer.id,
          type: docAEnregistrer.type,
          number: docAEnregistrer.number,
          customerId: docAEnregistrer.customerId,
          date: docAEnregistrer.date,
          dueDate: docAEnregistrer.dueDate,
          currency: docAEnregistrer.currency,
          exchangeRate: docAEnregistrer.exchangeRate,
          shippingCents: docAEnregistrer.shippingCents,
          depositAppliedCents: docAEnregistrer.depositAppliedCents,
          subtotalCents: docAEnregistrer.subtotalCents,
          discountTotalCents: docAEnregistrer.discountTotalCents,
          taxTotalCents: docAEnregistrer.taxTotalCents,
          withholdingCents: docAEnregistrer.withholdingCents,
          totalCents: docAEnregistrer.totalCents,
          paidCents: docAEnregistrer.paidCents,
          status: docAEnregistrer.status,
          notes: docAEnregistrer.notes || '',
          legalMentions: docAEnregistrer.legalMentions,
          templateStyle: docAEnregistrer.templateStyle,
          locationId: docAEnregistrer.locationId,
          customFields: docAEnregistrer.customFields,
          isRecurring: docAEnregistrer.isRecurring,
          recurringInterval: docAEnregistrer.recurringInterval,
          validerEtComptabiliser,
          lines: docAEnregistrer.lines.map((line) => ({
            productId: line.productId,
            description: line.description,
            quantity: line.quantity,
            unitPriceCents: line.unitPriceCents,
            discountPercent: line.discountPercent,
            taxRateId: line.taxRateId,
            accountId: line.accountId,
            costCenterId: line.costCenterId,
            locationId: line.locationId,
            projectId: line.projectId,
            billableCustomerId: line.billableCustomerId,
            subtotalCents: line.subtotalCents,
            taxCents: line.taxCents,
            totalCents: line.totalCents,
          })),
        });
        if (!resultatServeur.ok) {
          const message = resultatServeur.error || obtenirDictionnaire().notifications.erreurComptable;
          ctx.lireEtat().afficherNotification({
            title: obtenirDictionnaire().notifications.validationRefusee,
            description: message,
            variant: 'erreur',
          });
          return { ok: false, error: message };
        }
        await etat.initialiserDepuisApi();
        const notifDict = obtenirDictionnaire().notifications;
        ctx.lireEtat().afficherNotification({
          title: traduire('notifications.docEnregistre', {
            num: resultatServeur.number || docAEnregistrer.number,
          }),
          description: doitComptabiliser
            ? notifDict.ecritureGenereeEquilibree
            : notifDict.enregistreEnBrouillon,
          variant: 'succes',
          canUndo: true,
        });
        return { ok: true };
      } catch (err) {
        const notifDict = obtenirDictionnaire().notifications;
        const message = err instanceof Error ? err.message : notifDict.erreurComptable;
        ctx.lireEtat().afficherNotification({
          title: notifDict.validationRefusee,
          description: message,
          variant: 'erreur',
        });
        return { ok: false, error: message };
      }
    },

    mettreAJourStatutDocumentVente: async (docId, statut) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const cible = entreprise.salesDocuments.find((d) => d.id === docId);
      if (!cible) return;

      if (cible.status === 'brouillon' && statut !== 'brouillon' && statut !== 'annulée' && !cible.journalEntryId) {
        await etat.enregistrerDocumentVente({ ...cible, status: statut }, true);
        return;
      }

      if (statut === 'annulée' && cible.journalEntryId) {
        const ecritureOrig = entreprise.journalEntries.find((j) => j.id === cible.journalEntryId);
        if (ecritureOrig && ecritureOrig.status !== 'extournée') {
          try {
            const extourne = creerEcritureExtourne({
              original: ecritureOrig,
              reversalDate: new Date().toISOString().slice(0, 10),
              entryNumber: `OD-EXT-${String(entreprise.journalEntries.length + 1).padStart(4, '0')}`,
              reason: `Annulation document ${cible.number}`,
              createdBy: etat.currentUserName,
              periods: entreprise.fiscalPeriods,
            });
            const sauvegarde = await ctx.modifierEntrepriseActive((comp) => {
              const nouveauxMouvements = [...comp.inventoryMovements];
              const produitsMaj = comp.products.map((prod) => {
                const qteLigne = cible.lines
                  .filter((l) => l.productId === prod.id)
                  .reduce((s, l) => s + l.quantity, 0);
                if (qteLigne > 0 && prod.trackInventory && prod.purchaseCostCents > 0) {
                  const signe = cible.type === 'note_credit' ? -1 : 1;
                  nouveauxMouvements.unshift({
                    id: identifiantSuivantMoteur('im'),
                    date: extourne.date,
                    productId: prod.id,
                    type: signe > 0 ? 'entrée' : 'sortie',
                    qty: qteLigne,
                    unitCostCents: prod.purchaseCostCents,
                    totalCostCents: Math.round(prod.purchaseCostCents * qteLigne),
                    reference: extourne.reference,
                    reason: `Extourne annulation ${cible.number}`,
                    journalEntryId: extourne.id,
                  });
                  return { ...prod, stockQty: prod.stockQty + signe * qteLigne };
                }
                return prod;
              });
              const ecrituresMaj = comp.journalEntries.map((j) =>
                j.id === ecritureOrig.id ? { ...j, status: 'extournée' as const, reversedById: extourne.id } : j
              );
              return {
                ...comp,
                salesDocuments: comp.salesDocuments.map((d) =>
                  d.id === docId ? { ...d, status: 'annulée' } : d
                ),
                products: produitsMaj,
                inventoryMovements: nouveauxMouvements,
                journalEntries: ajouterEcritureScellee(ecrituresMaj, extourne),
                auditLogs: ajouterJournalAuditScelle(
                  comp.auditLogs,
                  ctx.creerAudit('extourne', 'Facture client', cible.id, cible.number, 'Annulée par écriture inverse')
                ),
              };
            }, true);
            if (!sauvegarde.ok) return;
            ctx.lireEtat().afficherNotification({
              title: traduire('notifications.docAnnuleExtourne', { num: cible.number }),
              variant: 'info',
              canUndo: true,
            });
            return;
          } catch (err) {
            const notifDict = obtenirDictionnaire().notifications;
            ctx.lireEtat().afficherNotification({
              title: notifDict.annulationRefusee,
              description: err instanceof Error ? err.message : notifDict.erreurGenerique,
              variant: 'erreur',
            });
            return;
          }
        }
      }

      await ctx.modifierEntrepriseActive((comp) => ({
        ...comp,
        salesDocuments: comp.salesDocuments.map((d) =>
          d.id === docId
            ? {
                ...d,
                status: statut,
                sentAt: statut === 'envoyée' ? new Date().toISOString() : d.sentAt,
                viewedAt: statut === 'vue' ? new Date().toISOString() : d.viewedAt,
              }
            : d
        ),
        auditLogs: ajouterJournalAuditScelle(
          comp.auditLogs,
          ctx.creerAudit(
            'modification',
            'Document de vente',
            cible.id,
            cible.number,
            `Statut → ${statut}`,
            `Statut : ${cible.status}`
          )
        ),
      }));
      ctx.lireEtat().afficherNotification({
        title: traduire('notifications.docMarqueStatut', {
          num: cible.number,
          statut: traduire(`statuts.${statut}`, statut.replace('_', ' ')),
        }),
        variant: 'succes',
      });
    },

    convertirDevisEnFacture: async (devisId) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const devis = entreprise.salesDocuments.find(
        (d) =>
          d.id === devisId &&
          (d.type === 'devis' || d.type === 'prefacture' || d.type === 'commande')
      );
      if (!devis) return null;

      const numeroFacture = `${entreprise.settings.invoicePrefix}-${new Date().getFullYear()}-${String(entreprise.salesDocuments.length + 1).padStart(4, '0')}`;
      const aujourdhui = '2026-11-22';
      const nouvelleFacture: DocumentVente = {
        ...devis,
        id: identifiantSuivantMoteur('inv'),
        type: 'facture',
        number: numeroFacture,
        date: aujourdhui,
        dueDate: new Date(Date.now() + 30 * 86400_000).toISOString().slice(0, 10),
        status: 'envoyée',
        paidCents: 0,
        convertedFromId: devis.id,
        shareToken: `pub_${Date.now().toString(36)}`,
        createdAt: new Date().toISOString(),
      };

      const res = await etat.enregistrerDocumentVente(nouvelleFacture, true);
      if (!res.ok) return null;

      await ctx.modifierEntrepriseActive((comp) => ({
        ...comp,
        salesDocuments: comp.salesDocuments.map((d) =>
          d.id === devisId ? { ...d, status: 'converti' } : d
        ),
      }));
      return nouvelleFacture;
    },

    radierCreanceIrrecouvrable: (factureId) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const facture = entreprise.salesDocuments.find((d) => d.id === factureId);
      if (!facture) return { ok: false, error: obtenirDictionnaire().notifications.factureIntrouvable };
      const ouvertCentimes = Math.max(
        0,
        facture.totalCents - (facture.withholdingCents || 0) - facture.paidCents
      );
      if (ouvertCentimes <= 0) {
        return { ok: false, error: obtenirDictionnaire().notifications.factureDejaSoldee };
      }
      const perteBase = convertirCentimesVersBase(ouvertCentimes, facture.exchangeRate || 1);
      const comptePerte = entreprise.accounts.find((a) => a.code === '6160') || entreprise.accounts[0];
      const compteClients = entreprise.accounts.find((a) => a.code === '1200') || entreprise.accounts[0];
      try {
        const je = construireEcritureValidee({
          entryNumber: `OD-RAD-${String(entreprise.journalEntries.length + 1).padStart(4, '0')}`,
          date: '2026-11-22',
          journal: 'OD',
          reference: `RAD-${facture.number}`,
          memo: `Radiation de créance irrécouvrable — ${facture.number}`,
          lines: [
            {
              id: identifiantSuivantMoteur('jl'),
              accountId: comptePerte.id,
              accountCode: comptePerte.code,
              accountName: comptePerte.name,
              description: `Créance irrécouvrable ${facture.number}`,
              debitCents: perteBase,
              creditCents: 0,
              currency: entreprise.settings.primaryCurrency,
            },
            {
              id: identifiantSuivantMoteur('jl'),
              accountId: compteClients.id,
              accountCode: compteClients.code,
              accountName: compteClients.name,
              description: `Solde client ${facture.number}`,
              debitCents: 0,
              creditCents: perteBase,
              currency: entreprise.settings.primaryCurrency,
              contactId: facture.customerId,
            },
          ],
          sourceType: 'ecriture_manuelle',
          sourceId: facture.id,
          createdBy: etat.currentUserName,
          periods: entreprise.fiscalPeriods,
        });
        ctx.modifierEntrepriseActive((comp) => ({
          ...comp,
          salesDocuments: comp.salesDocuments.map((d) =>
            d.id === factureId
              ? { ...d, status: 'annulée', notes: `${d.notes || ''} [Créance radiée]`.trim() }
              : d
          ),
          journalEntries: ajouterEcritureScellee(comp.journalEntries, je),
          auditLogs: ajouterJournalAuditScelle(
            comp.auditLogs,
            ctx.creerAudit('validation', 'Radiation créance', facture.id, facture.number, `Montant radié : ${perteBase} cts`)
          ),
        }), true);
        etat.afficherNotification({
          title: traduire('notifications.creanceRadieeTitre', { num: facture.number }),
          variant: 'info',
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

    enregistrerEncaissementClient: (paiement) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const client = entreprise.customers.find((cu) => cu.id === paiement.customerId);
      const banque = entreprise.bankAccounts.find((b) => b.id === paiement.bankAccountId);
      if (!client || !banque) {
        return { ok: false, error: obtenirDictionnaire().notifications.clientOuBanqueIntrouvable };
      }

      try {
        const je = comptabiliserEncaissementClient({
          payment: paiement,
          customerName: client.name,
          bankAccount: banque,
          invoices: entreprise.salesDocuments,
          accounts: entreprise.accounts,
          periods: entreprise.fiscalPeriods,
          entryNumber: `BQ-${paiement.date.slice(0, 4)}-${String(entreprise.journalEntries.length + 1).padStart(4, '0')}`,
          createdBy: etat.currentUserName,
        });

        const paiementAvecEcriture = { ...paiement, journalEntryId: je.id };

        ctx.modifierEntrepriseActive((comp) => {
          const docsMaj = comp.salesDocuments.map((doc) => {
            const affectation = paiement.allocations.find((a) => a.documentId === doc.id);
            if (!affectation) return doc;
            const netDu = Math.max(0, doc.totalCents - (doc.withholdingCents || 0));
            const nouveauPaye = Math.min(netDu, doc.paidCents + affectation.amountCents);
            const nouveauStatut: StatutDocumentVente =
              nouveauPaye >= netDu ? 'payée' : 'partiellement_payée';
            return { ...doc, paidCents: nouveauPaye, status: nouveauStatut };
          });

          const nouvelleTxBanque: TransactionBancaire = {
            id: identifiantSuivantMoteur('bt'),
            bankAccountId: banque.id,
            date: paiement.date,
            description: `Encaissement ${paiement.number} — ${client.name}`,
            payeeName: client.name,
            amountCents: paiement.amountCents,
            currency: banque.currency,
            status: 'catégorisée',
            matchedDocId: paiement.allocations[0]?.documentId,
            matchedDocType: 'facture',
            categoryAccountId: 'acc_1200',
            journalEntryId: je.id,
            reference: paiement.reference,
          };

          return {
            ...comp,
            salesDocuments: docsMaj,
            customerPayments: [paiementAvecEcriture, ...comp.customerPayments],
            journalEntries: ajouterEcritureScellee(comp.journalEntries, je),
            bankTransactions: [nouvelleTxBanque, ...comp.bankTransactions],
            auditLogs: ajouterJournalAuditScelle(
              comp.auditLogs,
              ctx.creerAudit('création', 'Encaissement', paiement.id, paiement.number, client.name)
            ),
          };
        }, true);

        etat.afficherNotification({
          title: traduire('notifications.encaissementEnregistre', { num: paiement.number }),
          description: obtenirDictionnaire().notifications.glFactureBanqueMaj,
          variant: 'succes',
          canUndo: true,
        });
        return { ok: true };
      } catch (err) {
        const notifDict = obtenirDictionnaire().notifications;
        const message = err instanceof Error ? err.message : notifDict.erreurComptable;
        etat.afficherNotification({
          title: notifDict.encaissementRefuse,
          description: message,
          variant: 'erreur',
        });
        return { ok: false, error: message };
      }
    },

    enregistrerRecuVenteImmediat: async (doc, compteBancaireId, methode) => {
      const etat = ctx.lireEtat();
      const docRecu: DocumentVente = {
        ...doc,
        type: 'recu_vente',
        paidCents: 0,
        status: 'envoyée',
      };
      const resVente = await etat.enregistrerDocumentVente(docRecu, true);
      if (!resVente.ok) return resVente;

      const netAPayer = Math.max(0, docRecu.totalCents - (docRecu.withholdingCents || 0));
      if (netAPayer > 0) {
        const resPaiement = etat.enregistrerEncaissementClient({
          id: identifiantSuivantMoteur('cpay'),
          number: `ENC-CPT-${String(etat.obtenirEntrepriseActive().customerPayments.length + 1).padStart(4, '0')}`,
          customerId: docRecu.customerId,
          date: docRecu.date,
          bankAccountId: compteBancaireId,
          method: methode,
          currency: docRecu.currency,
          exchangeRate: docRecu.exchangeRate,
          amountCents: netAPayer,
          allocations: [{ documentId: docRecu.id, documentNumber: docRecu.number, amountCents: netAPayer }],
          reference: docRecu.number,
          notes: 'Encaissement comptoir immédiat',
          createdAt: new Date().toISOString(),
        });
        if (!resPaiement.ok) return resPaiement;
      }
      return { ok: true };
    },

    imputerAvoirSurFacture: ({ creditNoteId, invoiceId, amountForeignCents }) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const avoir = entreprise.salesDocuments.find((d) => d.id === creditNoteId && d.type === 'note_credit');
      const facture = entreprise.salesDocuments.find((d) => d.id === invoiceId && d.type === 'facture');
      if (!avoir || !facture) {
        return { ok: false, error: obtenirDictionnaire().notifications.avoirOuFactureIntrouvable };
      }

      const creditDispo = Math.max(0, avoir.totalCents - (avoir.withholdingCents || 0) - avoir.paidCents);
      const factureOuverte = Math.max(0, facture.totalCents - (facture.withholdingCents || 0) - facture.paidCents);
      const impute = Math.min(amountForeignCents, creditDispo, factureOuverte);
      if (impute <= 0) {
        return { ok: false, error: obtenirDictionnaire().notifications.aucunMontantImputer };
      }

      ctx.modifierEntrepriseActive((comp) => ({
        ...comp,
        salesDocuments: comp.salesDocuments.map((d) => {
          if (d.id === avoir.id || d.id === facture.id) {
            const nouveauPaye = d.paidCents + impute;
            const soldeComplet = nouveauPaye >= d.totalCents - (d.withholdingCents || 0);
            return { ...d, paidCents: nouveauPaye, status: soldeComplet ? 'payée' : 'partiellement_payée' };
          }
          return d;
        }),
        auditLogs: ajouterJournalAuditScelle(
          comp.auditLogs,
          ctx.creerAudit('modification', 'Lettrage avoir', facture.id, `${avoir.number} → ${facture.number}`, `${impute} cts`)
        ),
      }), true);
      etat.afficherNotification({
        title: traduire('notifications.avoirImpute', {
          avoir: avoir.number,
          facture: facture.number,
        }),
        variant: 'succes',
        canUndo: true,
      });
      return { ok: true };
    },

    imputerAcompteSurFacture: ({ depositPaymentId, invoiceId, amountForeignCents, date }) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const acompte = entreprise.customerPayments.find((p) => p.id === depositPaymentId);
      const facture = entreprise.salesDocuments.find((d) => d.id === invoiceId && d.type === 'facture');
      if (!acompte || !facture) {
        return { ok: false, error: obtenirDictionnaire().notifications.acompteOuFactureIntrouvable };
      }

      const dejaAlloue = acompte.allocations.reduce((s, a) => s + a.amountCents, 0);
      const acompteDispo = Math.max(0, acompte.amountCents - dejaAlloue);
      const factureOuverte = Math.max(0, facture.totalCents - (facture.withholdingCents || 0) - facture.paidCents);
      const impute = Math.min(amountForeignCents, acompteDispo, factureOuverte);
      if (impute <= 0) {
        return { ok: false, error: obtenirDictionnaire().notifications.montantAcompteInsuffisant };
      }
      const client = entreprise.customers.find((cu) => cu.id === facture.customerId);

      try {
        const je = comptabiliserImputationAcompte({
          customerName: client?.name || 'Client',
          customerId: facture.customerId,
          invoice: facture,
          amountForeignCents: impute,
          date,
          accounts: entreprise.accounts,
          periods: entreprise.fiscalPeriods,
          entryNumber: `OD-${date.slice(0, 4)}-${String(entreprise.journalEntries.length + 1).padStart(4, '0')}`,
          createdBy: etat.currentUserName,
        });
        ctx.modifierEntrepriseActive((comp) => ({
          ...comp,
          customerPayments: comp.customerPayments.map((p) =>
            p.id === acompte.id
              ? {
                  ...p,
                  isDeposit: acompteDispo - impute > 0,
                  allocations: [...p.allocations, { documentId: facture.id, documentNumber: facture.number, amountCents: impute }],
                }
              : p
          ),
          salesDocuments: comp.salesDocuments.map((d) => {
            if (d.id !== facture.id) return d;
            const nouveauPaye = d.paidCents + impute;
            const soldeComplet = nouveauPaye >= d.totalCents - (d.withholdingCents || 0);
            return {
              ...d,
              depositAppliedCents: d.depositAppliedCents + impute,
              paidCents: nouveauPaye,
              status: soldeComplet ? 'payée' : 'partiellement_payée',
            };
          }),
          journalEntries: ajouterEcritureScellee(comp.journalEntries, je),
          auditLogs: ajouterJournalAuditScelle(
            comp.auditLogs,
            ctx.creerAudit('validation', 'Imputation acompte', facture.id, `${acompte.number} → ${facture.number}`)
          ),
        }), true);
        etat.afficherNotification({
          title: traduire('notifications.acompteImpute', {
            acompte: acompte.number,
            facture: facture.number,
          }),
          variant: 'succes',
          canUndo: true,
        });
        return { ok: true };
      } catch (err) {
        const notifDict = obtenirDictionnaire().notifications;
        const msg = err instanceof Error ? err.message : notifDict.erreurGenerique;
        etat.afficherNotification({
          title: notifDict.imputationRefusee,
          description: msg,
          variant: 'erreur',
        });
        return { ok: false, error: msg };
      }
    },

    comptabiliserLotFacturesVente: async (lignes) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const valides = lignes.filter((r) => r.customerId && r.amountCents > 0);
      if (valides.length === 0) {
        return {
          ok: false,
          created: 0,
          error: obtenirDictionnaire().notifications.aucuneLigneFacturer,
        };
      }

      let creees = 0;
      for (const r of valides) {
        const client = entreprise.customers.find((cu) => cu.id === r.customerId);
        const tr = entreprise.taxRates.find((t) => t.id === r.taxRateId);
        const taxe = pourcentageDeCentimes(r.amountCents, tr?.ratePercent || 0);
        const num = `${entreprise.settings.invoicePrefix}-LOT-${String(etat.obtenirEntrepriseActive().salesDocuments.length + 1).padStart(4, '0')}`;
        const doc: DocumentVente = {
          id: identifiantSuivantMoteur('inv'),
          type: 'facture',
          number: num,
          customerId: r.customerId,
          date: r.date,
          dueDate: avancerDateRecurrente(r.date, 'mensuel'),
          currency: client?.currency || entreprise.settings.primaryCurrency,
          exchangeRate: 1,
          lines: [
            {
              id: identifiantSuivantMoteur('sl'),
              description: r.description || 'Facturation par lot',
              quantity: 1,
              unitPriceCents: r.amountCents,
              discountPercent: 0,
              taxRateId: r.taxRateId,
              accountId: 'acc_4120',
              subtotalCents: r.amountCents,
              taxCents: taxe,
              totalCents: r.amountCents + taxe,
            },
          ],
          shippingCents: 0,
          depositAppliedCents: 0,
          subtotalCents: r.amountCents,
          discountTotalCents: 0,
          taxTotalCents: taxe,
          withholdingCents: 0,
          totalCents: r.amountCents + taxe,
          paidCents: 0,
          status: 'envoyée',
          templateStyle: 'moderne',
          shareToken: `pub_${Date.now().toString(36)}_${creees}`,
          createdAt: new Date().toISOString(),
        };
        const res = await etat.enregistrerDocumentVente(doc, true);
        if (!res.ok) return { ok: false, created: creees, error: res.error };
        creees += 1;
      }
      return { ok: true, created: creees };
    },

    enregistrerRemboursementClient: ({
      customerId,
      creditNoteId,
      bankAccountId,
      date,
      amountCents,
      method,
      reference,
      notes,
    }) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const client = entreprise.customers.find((c) => c.id === customerId);
      const banque = entreprise.bankAccounts.find((b) => b.id === bankAccountId);
      if (!client || !banque) {
        return { ok: false, error: obtenirDictionnaire().notifications.clientOuBanqueIntrouvable };
      }
      if (amountCents <= 0) {
        return { ok: false, error: obtenirDictionnaire().notifications.montantRembPositif };
      }

      const avoir = creditNoteId
        ? entreprise.salesDocuments.find((d) => d.id === creditNoteId && d.type === 'note_credit')
        : undefined;
      if (avoir) {
        const disponible = Math.max(0, avoir.totalCents - (avoir.withholdingCents || 0) - avoir.paidCents);
        if (amountCents > disponible) {
          return { ok: false, error: obtenirDictionnaire().notifications.rembDepasseAvoir };
        }
      }

      const taux =
        entreprise.exchangeRates.find((r) => r.currency === banque.currency)?.rateToBase || 1;
      const montantBase = convertirCentimesVersBase(amountCents, taux);
      const compteClients =
        entreprise.accounts.find((a) => a.code === '1200') || entreprise.accounts[0];
      const compteBanqueGl =
        entreprise.accounts.find((a) => a.id === banque.glAccountId) || entreprise.accounts[0];
      const numRemb = `RMB-${date.slice(0, 4)}-${String(entreprise.journalEntries.length + 1).padStart(4, '0')}`;

      try {
        const je = construireEcritureValidee({
          entryNumber: `BQ-${date.slice(0, 4)}-${String(entreprise.journalEntries.length + 1).padStart(4, '0')}`,
          date,
          journal: 'BQ',
          reference: reference || numRemb,
          memo: `Remboursement client — ${client.name}${avoir ? ` (${avoir.number})` : ''}`,
          lines: [
            {
              id: identifiantSuivantMoteur('jl'),
              accountId: compteClients.id,
              accountCode: compteClients.code,
              accountName: compteClients.name,
              description: notes || `Remboursement client ${client.name}`,
              debitCents: montantBase,
              creditCents: 0,
              currency: banque.currency,
              contactId: client.id,
              contactName: client.name,
            },
            {
              id: identifiantSuivantMoteur('jl'),
              accountId: compteBanqueGl.id,
              accountCode: compteBanqueGl.code,
              accountName: compteBanqueGl.name,
              description: `Sortie ${method} — ${reference || numRemb}`,
              debitCents: 0,
              creditCents: montantBase,
              currency: banque.currency,
            },
          ],
          sourceType: 'remboursement_client',
          sourceId: avoir?.id || client.id,
          createdBy: etat.currentUserName,
          periods: entreprise.fiscalPeriods,
        });

        const txBanque: TransactionBancaire = {
          id: identifiantSuivantMoteur('bt'),
          bankAccountId: banque.id,
          date,
          description: `Remboursement client ${numRemb} — ${client.name}`,
          payeeName: client.name,
          amountCents: -amountCents,
          currency: banque.currency,
          status: 'catégorisée',
          matchedDocId: avoir?.id,
          categoryAccountId: compteClients.id,
          journalEntryId: je.id,
          reference: reference || numRemb,
        };

        ctx.modifierEntrepriseActive((comp) => ({
          ...comp,
          salesDocuments: avoir
            ? comp.salesDocuments.map((d) => {
                if (d.id !== avoir.id) return d;
                const nouveauPaye = d.paidCents + amountCents;
                const solde = nouveauPaye >= d.totalCents - (d.withholdingCents || 0);
                return {
                  ...d,
                  paidCents: nouveauPaye,
                  status: solde ? 'payée' : 'partiellement_payée',
                };
              })
            : comp.salesDocuments,
          journalEntries: ajouterEcritureScellee(comp.journalEntries, je),
          bankTransactions: [txBanque, ...comp.bankTransactions],
          auditLogs: ajouterJournalAuditScelle(
            comp.auditLogs,
            ctx.creerAudit(
              'validation',
              'Remboursement client',
              je.id,
              numRemb,
              `${client.name} · ${montantBase} cts`
            )
          ),
        }), true);

        etat.afficherNotification({
          title: traduire('notifications.remboursementComptabilise', { num: numRemb }),
          description: obtenirDictionnaire().notifications.glClientBanqueMaj,
          variant: 'succes',
          canUndo: true,
        });
        return { ok: true };
      } catch (err) {
        const notifDict = obtenirDictionnaire().notifications;
        const msg = err instanceof Error ? err.message : notifDict.erreurComptable;
        etat.afficherNotification({
          title: notifDict.remboursementRefuse,
          description: msg,
          variant: 'erreur',
        });
        return { ok: false, error: msg };
      }
    },

    enregistrerOpportuniteCrm: (opportunite) => {
      ctx.modifierEntrepriseActive((comp) => {
        const liste = comp.crmOpportunities || [];
        const existe = liste.some((o) => o.id === opportunite.id);
        return {
          ...comp,
          crmOpportunities: existe
            ? liste.map((o) => (o.id === opportunite.id ? opportunite : o))
            : [opportunite, ...liste],
          auditLogs: ajouterJournalAuditScelle(
            comp.auditLogs,
            ctx.creerAudit(
              existe ? 'modification' : 'création',
              'Opportunité CRM',
              opportunite.id,
              opportunite.title,
              `Étape : ${opportunite.stage}`
            )
          ),
        };
      });
      ctx.lireEtat().afficherNotification({
        title: traduire('notifications.opportuniteEnregistree', { titre: opportunite.title }),
        variant: 'succes',
      });
    },

    convertirOpportuniteEnDevis: async (opportuniteId) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const opp = (entreprise.crmOpportunities || []).find((o) => o.id === opportuniteId);
      if (!opp) return null;
      const client =
        entreprise.customers.find((c) => c.id === opp.customerId) || entreprise.customers[0];
      if (!client) return null;

      const numero = `${entreprise.settings.quotePrefix}-${new Date().getFullYear()}-${String(entreprise.salesDocuments.length + 1).padStart(4, '0')}`;
      const tr = entreprise.taxRates.find((t) => t.id === (client.defaultTaxId || 'tax_tca10'));
      const taxe = pourcentageDeCentimes(opp.estimatedAmountCents, tr?.ratePercent || 0);
      const devis: DocumentVente = {
        id: identifiantSuivantMoteur('quo'),
        type: 'devis',
        number: numero,
        customerId: client.id,
        date: '2026-11-22',
        dueDate: opp.expectedCloseDate || '2026-12-22',
        currency: opp.currency || client.currency,
        exchangeRate: 1,
        lines: [
          {
            id: identifiantSuivantMoteur('sl'),
            description: opp.title,
            quantity: 1,
            unitPriceCents: opp.estimatedAmountCents,
            discountPercent: 0,
            taxRateId: tr?.id || 'tax_tca10',
            accountId: 'acc_4100',
            subtotalCents: opp.estimatedAmountCents,
            taxCents: taxe,
            totalCents: opp.estimatedAmountCents + taxe,
          },
        ],
        shippingCents: 0,
        depositAppliedCents: 0,
        subtotalCents: opp.estimatedAmountCents,
        discountTotalCents: 0,
        taxTotalCents: taxe,
        withholdingCents: 0,
        totalCents: opp.estimatedAmountCents + taxe,
        paidCents: 0,
        status: 'envoyée',
        notes: opp.notes || `Devis issu de l'opportunité CRM : ${opp.title}`,
        templateStyle: 'moderne',
        shareToken: `pub_${Date.now().toString(36)}`,
        createdAt: new Date().toISOString(),
      };

      const res = await etat.enregistrerDocumentVente(devis, false);
      if (!res.ok) return null;

      await ctx.modifierEntrepriseActive((comp) => ({
        ...comp,
        crmOpportunities: (comp.crmOpportunities || []).map((o) =>
          o.id === opp.id
            ? {
                ...o,
                stage: o.stage === 'prospect' || o.stage === 'qualification' ? 'offre_envoyee' : o.stage,
                convertedDocId: devis.id,
              }
            : o
        ),
      }));
      etat.afficherNotification({
        title: traduire('notifications.devisCreeDepuisOpp', { num: devis.number }),
        variant: 'succes',
      });
      return devis;
    },

    enregistrerContratClient: (contrat) => {
      ctx.modifierEntrepriseActive((comp) => {
        const liste = comp.crmContracts || [];
        const existe = liste.some((c) => c.id === contrat.id);
        return {
          ...comp,
          crmContracts: existe
            ? liste.map((c) => (c.id === contrat.id ? contrat : c))
            : [contrat, ...liste],
          auditLogs: ajouterJournalAuditScelle(
            comp.auditLogs,
            ctx.creerAudit(
              existe ? 'modification' : 'création',
              'Contrat client',
              contrat.id,
              contrat.number,
              contrat.title
            )
          ),
        };
      });
      ctx.lireEtat().afficherNotification({
        title: traduire('notifications.contratEnregistre', { num: contrat.number }),
        variant: 'succes',
      });
    },

    ajouterAvisClient: (avis) => {
      const cree = { ...avis, id: identifiantSuivantMoteur('rev') };
      ctx.modifierEntrepriseActive((comp) => ({
        ...comp,
        customerReviews: [cree, ...(comp.customerReviews || [])],
      }));
      ctx.lireEtat().afficherNotification({
        title: traduire('notifications.avisAjoute', { note: avis.rating }),
        variant: 'succes',
      });
    },

    basculerPublicationAvisClient: (avisId) => {
      ctx.modifierEntrepriseActive((comp) => ({
        ...comp,
        customerReviews: (comp.customerReviews || []).map((r) =>
          r.id === avisId ? { ...r, isPublished: !r.isPublished } : r
        ),
      }));
    },
  };
}
