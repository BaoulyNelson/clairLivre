// ============================================================================
// ACTIONS ACHATS, FOURNISSEURS, BONS DE COMMANDE & STOCKS — CLAIRLIVRE
// ============================================================================

import {
  avancerDateRecurrente,
  comptabiliserAjustementStockMultiLignes,
  comptabiliserAssemblageKit,
  comptabiliserFactureDepuisBonCommande,
  comptabiliserReceptionCommande,
} from '../../moteur/moteurAvance';
import {
  ajouterEcritureScellee,
  ajouterJournalAuditScelle,
  comptabiliserDocumentAchat,
  comptabiliserPaiementFournisseur,
  construireEcritureValidee,
  identifiantSuivantMoteur,
} from '../../moteur/moteurComptable';
import type {
  BonCommandeAchat,
  DocumentAchat,
  Produit,
  ReceptionMarchandise,
} from '../../types/comptabilite';
import {
  convertirCentimesVersBase,
  pourcentageDeCentimes,
  versCentimes,
} from '../../utilitaires/monnaie';
import { clientApi } from '../../services/clientApi';
import { obtenirDictionnaire, traduire } from '../../traductions';
import type { ContexteActionsMagasin, EtatMagasinApplication } from '../typesMagasin';

type ActionsAchatsEtStocks = Pick<
  EtatMagasinApplication,
  | 'enregistrerFournisseur'
  | 'enregistrerDocumentAchat'
  | 'approuverDocumentAchat'
  | 'enregistrerPaiementFournisseur'
  | 'enregistrerBonCommande'
  | 'receptionnerBonCommande'
  | 'convertirBonCommandeEnFacture'
  | 'creerBonsCommandeReapprovisionnement'
  | 'ajusterStockProduit'
  | 'comptabiliserAjustementStockMulti'
  | 'assemblerKitProduit'
  | 'comptabiliserLotDepenses'
  | 'encaisserRemboursementFournisseur'
>;

export function creerActionsAchatsEtStocks(ctx: ContexteActionsMagasin): ActionsAchatsEtStocks {
  return {
    enregistrerFournisseur: (fournisseur) => {
      ctx.modifierEntrepriseActive((entreprise) => {
        const existe = entreprise.vendors.some((v) => v.id === fournisseur.id);
        return {
          ...entreprise,
          vendors: existe
            ? entreprise.vendors.map((v) => (v.id === fournisseur.id ? fournisseur : v))
            : [fournisseur, ...entreprise.vendors],
          auditLogs: ajouterJournalAuditScelle(
            entreprise.auditLogs,
            ctx.creerAudit(existe ? 'modification' : 'création', 'Fournisseur', fournisseur.id, fournisseur.name)
          ),
        };
      });
      ctx.lireEtat().afficherNotification({
        title: traduire('notifications.fournisseurEnregistre', { nom: fournisseur.name }),
        variant: 'succes',
      });
    },

    enregistrerDocumentAchat: async (doc, comptabiliserMaintenant, afficherSucces = true) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const fournisseur = entreprise.vendors.find((v) => v.id === doc.vendorId);
      const notifDict = obtenirDictionnaire().notifications;
      if (!fournisseur) {
        etat.afficherNotification({
          title: notifDict.enregistrementRefuse,
          description: notifDict.fournisseurIntrouvable,
          variant: 'erreur',
        });
        return { ok: false, error: notifDict.fournisseurIntrouvable };
      }
      if (doc.type === 'bon_commande') {
        return { ok: false, error: notifDict.documentIntrouvable };
      }
      if (doc.type === 'depense' && !doc.bankAccountId) {
        const message = obtenirDictionnaire().modalesTx.encaissement.aucunCompteTresorerieConfigure;
        etat.afficherNotification({
          title: notifDict.enregistrementRefuse,
          description: message,
          variant: 'erreur',
        });
        return { ok: false, error: message };
      }

      try {
        const resultatServeur = await clientApi.enregistrerDocumentAchatServeur(
          doc,
          comptabiliserMaintenant
        );
        if (!resultatServeur.ok) {
          throw new Error(resultatServeur.error || notifDict.erreurComptable);
        }
        await etat.initialiserDepuisApi();
        const enAttenteApprobation = resultatServeur.documentStatus === 'à_approuver';

        if (afficherSucces) {
          etat.afficherNotification({
            title: enAttenteApprobation
              ? traduire('notifications.docSoumisApprobation', { num: resultatServeur.number || doc.number })
              : resultatServeur.journalEntryId
                ? traduire('notifications.docComptabilise', { num: resultatServeur.number || doc.number })
                : traduire('notifications.docEnregistre', { num: resultatServeur.number || doc.number }),
            variant: enAttenteApprobation ? 'info' : 'succes',
          });
        }
        return { ok: true };
      } catch (err) {
        const msg = err instanceof Error ? err.message : notifDict.erreurComptable;
        etat.afficherNotification({
          title: notifDict.enregistrementRefuse,
          description: msg,
          variant: 'erreur',
        });
        return { ok: false, error: msg };
      }
    },

    approuverDocumentAchat: async (docId) => {
      const etat = ctx.lireEtat();
      const notifDict = obtenirDictionnaire().notifications;
      const doc = etat.obtenirEntrepriseActive().purchaseDocuments.find((d) => d.id === docId);
      if (!doc) return { ok: false, error: notifDict.documentIntrouvable };
      try {
        const resultatServeur = await clientApi.approuverDocumentAchatServeur(docId);
        if (!resultatServeur.ok) {
          throw new Error(resultatServeur.error || notifDict.erreurComptable);
        }
        await etat.initialiserDepuisApi();
        etat.afficherNotification({
          title: traduire('notifications.docComptabilise', { num: doc.number }),
          variant: 'succes',
        });
        return { ok: true };
      } catch (err) {
        const message = err instanceof Error ? err.message : notifDict.erreurComptable;
        etat.afficherNotification({
          title: notifDict.enregistrementRefuse,
          description: message,
          variant: 'erreur',
        });
        return { ok: false, error: message };
      }
    },

    enregistrerPaiementFournisseur: (paiement) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const fournisseur = entreprise.vendors.find((v) => v.id === paiement.vendorId);
      const banque = entreprise.bankAccounts.find((b) => b.id === paiement.bankAccountId);
      if (!fournisseur || !banque) {
        return { ok: false, error: obtenirDictionnaire().notifications.fournisseurOuBanqueIntrouvable };
      }

      try {
        const je = comptabiliserPaiementFournisseur({
          payment: paiement,
          vendorName: fournisseur.name,
          bankAccount: banque,
          bills: entreprise.purchaseDocuments,
          accounts: entreprise.accounts,
          periods: entreprise.fiscalPeriods,
          entryNumber: `BQ-${paiement.date.slice(0, 4)}-${String(entreprise.journalEntries.length + 1).padStart(4, '0')}`,
          createdBy: etat.currentUserName,
        });

        ctx.modifierEntrepriseActive((comp) => ({
          ...comp,
          purchaseDocuments: comp.purchaseDocuments.map((doc) => {
            const alloc = paiement.allocations.find((a) => a.documentId === doc.id);
            if (!alloc) return doc;
            const netDu = Math.max(0, doc.totalCents - (doc.withholdingCents || 0));
            const nouveauPaye = Math.min(netDu, doc.paidCents + alloc.amountCents);
            return {
              ...doc,
              paidCents: nouveauPaye,
              status: nouveauPaye >= netDu ? 'payée' : 'partiellement_payée',
            };
          }),
          vendorPayments: [{ ...paiement, journalEntryId: je.id }, ...comp.vendorPayments],
          journalEntries: ajouterEcritureScellee(comp.journalEntries, je),
          bankTransactions: [
            {
              id: identifiantSuivantMoteur('bt'),
              bankAccountId: banque.id,
              date: paiement.date,
              description: `Paiement fournisseur ${paiement.number} — ${fournisseur.name}`,
              payeeName: fournisseur.name,
              amountCents: -paiement.amountCents,
              currency: banque.currency,
              status: 'catégorisée',
              matchedDocId: paiement.allocations[0]?.documentId,
              matchedDocType: 'facture_fournisseur',
              categoryAccountId: 'acc_2100',
              journalEntryId: je.id,
            },
            ...comp.bankTransactions,
          ],
          auditLogs: ajouterJournalAuditScelle(
            comp.auditLogs,
            ctx.creerAudit('création', 'Paiement fournisseur', paiement.id, paiement.number, fournisseur.name)
          ),
        }), true);

        etat.afficherNotification({
          title: traduire('notifications.paiementComptabilise', { num: paiement.number }),
          variant: 'succes',
          canUndo: true,
        });
        return { ok: true };
      } catch (err) {
        const notifDict = obtenirDictionnaire().notifications;
        const msg = err instanceof Error ? err.message : notifDict.erreurGenerique;
        etat.afficherNotification({
          title: notifDict.paiementRefuse,
          description: msg,
          variant: 'erreur',
        });
        return { ok: false, error: msg };
      }
    },

    enregistrerBonCommande: (bc) => {
      ctx.modifierEntrepriseActive((entreprise) => {
        const existe = (entreprise.purchaseOrders || []).some((x) => x.id === bc.id);
        return {
          ...entreprise,
          purchaseOrders: existe
            ? entreprise.purchaseOrders.map((x) => (x.id === bc.id ? bc : x))
            : [bc, ...(entreprise.purchaseOrders || [])],
          auditLogs: ajouterJournalAuditScelle(
            entreprise.auditLogs,
            ctx.creerAudit(existe ? 'modification' : 'création', 'Bon de commande', bc.id, bc.number)
          ),
        };
      });
      ctx.lireEtat().afficherNotification({
        title: traduire('notifications.bcEnregistre', { num: bc.number }),
        variant: 'succes',
      });
    },

    receptionnerBonCommande: ({ poId, date, warehouseId, receivedByLine }) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const bc = (entreprise.purchaseOrders || []).find((p) => p.id === poId);
      if (!bc) return { ok: false, error: obtenirDictionnaire().notifications.bcIntrouvable };
      if (bc.status === 'annulé' || bc.status === 'facturé') {
        return { ok: false, error: obtenirDictionnaire().notifications.bcNonReceptionnable };
      }

      const fournisseur = entreprise.vendors.find((v) => v.id === bc.vendorId);
      const articlesARecevoir = bc.lines
        .map((l) => {
          const demande = Math.max(0, Math.min(l.qtyOrdered - l.qtyReceived, receivedByLine[l.id] || 0));
          return { line: l, qtyReceived: demande };
        })
        .filter((x) => x.qtyReceived > 0);

      if (articlesARecevoir.length === 0) {
        return { ok: false, error: obtenirDictionnaire().notifications.saisirQteRecue };
      }

      const taux = bc.exchangeRate || 1;
      const reception: ReceptionMarchandise = {
        id: identifiantSuivantMoteur('recp'),
        number: `REC-2026-${String((entreprise.goodsReceipts || []).length + 1).padStart(4, '0')}`,
        purchaseOrderId: bc.id,
        purchaseOrderNumber: bc.number,
        vendorId: bc.vendorId,
        warehouseId: warehouseId || bc.warehouseId,
        date,
        items: articlesARecevoir.map(({ line, qtyReceived }) => ({
          productId: line.productId,
          description: line.description,
          qtyReceived,
          unitCostCents: line.unitCostCents,
        })),
        totalValueBaseCents: articlesARecevoir.reduce(
          (s, { line, qtyReceived }) => s + convertirCentimesVersBase(Math.round(qtyReceived * line.unitCostCents), taux),
          0
        ),
        createdAt: new Date().toISOString(),
      };

      try {
        const je = comptabiliserReceptionCommande({
          receipt: reception,
          po: bc,
          vendorName: fournisseur?.name || 'Fournisseur',
          products: entreprise.products,
          accounts: entreprise.accounts,
          periods: entreprise.fiscalPeriods,
          entryNumber: `AC-${date.slice(0, 4)}-${String(entreprise.journalEntries.length + 1).padStart(4, '0')}`,
          createdBy: etat.currentUserName,
        });
        reception.journalEntryId = je.id;

        ctx.modifierEntrepriseActive((comp) => {
          const produitsMaj = comp.products.map((p) => {
            const artRecu = articlesARecevoir.find((x) => x.line.productId === p.id);
            if (!artRecu || !p.trackInventory) return p;
            const ajoutQte = artRecu.qtyReceived;
            const ajoutCoutBase = convertirCentimesVersBase(artRecu.line.unitCostCents, taux);
            const ancienneVal = p.stockQty * p.purchaseCostCents;
            const nouvelleQte = p.stockQty + ajoutQte;
            const nouveauCout =
              nouvelleQte > 0 ? Math.round((ancienneVal + ajoutQte * ajoutCoutBase) / nouvelleQte) : ajoutCoutBase;
            return { ...p, stockQty: nouvelleQte, purchaseCostCents: nouveauCout };
          });

          const nouveauxMouvements = articlesARecevoir
            .filter((x) => x.line.productId)
            .map((x) => ({
              id: identifiantSuivantMoteur('im'),
              date,
              productId: x.line.productId!,
              warehouseId: reception.warehouseId,
              type: 'entrée' as const,
              qty: x.qtyReceived,
              unitCostCents: convertirCentimesVersBase(x.line.unitCostCents, taux),
              totalCostCents: convertirCentimesVersBase(Math.round(x.qtyReceived * x.line.unitCostCents), taux),
              reference: reception.number,
              reason: `Réception BC ${bc.number}`,
              journalEntryId: je.id,
            }));

          const lignesBcMaj = bc.lines.map((l) => {
            const artRecu = articlesARecevoir.find((x) => x.line.id === l.id);
            return artRecu ? { ...l, qtyReceived: l.qtyReceived + artRecu.qtyReceived } : l;
          });
          const toutRecu = lignesBcMaj.every((l) => l.qtyReceived >= l.qtyOrdered);

          return {
            ...comp,
            products: produitsMaj,
            inventoryMovements: [...nouveauxMouvements, ...comp.inventoryMovements],
            goodsReceipts: [reception, ...(comp.goodsReceipts || [])],
            purchaseOrders: (comp.purchaseOrders || []).map((p) =>
              p.id === bc.id
                ? { ...p, lines: lignesBcMaj, status: toutRecu ? 'reçu' : 'partiellement_reçu' }
                : p
            ),
            journalEntries: ajouterEcritureScellee(comp.journalEntries, je),
            auditLogs: ajouterJournalAuditScelle(
              comp.auditLogs,
              ctx.creerAudit('validation', 'Réception commande', reception.id, reception.number, `BC ${bc.number}`)
            ),
          };
        }, true);

        etat.afficherNotification({
          title: traduire('notifications.receptionComptabilisee', { num: reception.number }),
          variant: 'succes',
          canUndo: true,
        });
        return { ok: true };
      } catch (err) {
        const notifDict = obtenirDictionnaire().notifications;
        const msg = err instanceof Error ? err.message : notifDict.erreurGenerique;
        etat.afficherNotification({
          title: notifDict.receptionRefusee,
          description: msg,
          variant: 'erreur',
        });
        return { ok: false, error: msg };
      }
    },

    convertirBonCommandeEnFacture: async (poId, date) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const bc = (entreprise.purchaseOrders || []).find((p) => p.id === poId);
      if (!bc) return { ok: false, error: obtenirDictionnaire().notifications.bcIntrouvable };
      if (bc.status === 'facturé') {
        return { ok: false, error: obtenirDictionnaire().notifications.bcDejaFacture };
      }
      const fournisseur = entreprise.vendors.find((v) => v.id === bc.vendorId);

      const lignesDoc = bc.lines.map((l) => {
        const tr = entreprise.taxRates.find((t) => t.id === l.taxRateId);
        const sub = Math.round(l.qtyOrdered * l.unitCostCents);
        const taxe = pourcentageDeCentimes(sub, tr?.ratePercent || 0);
        return {
          id: identifiantSuivantMoteur('pl'),
          productId: l.productId,
          description: l.description,
          quantity: l.qtyOrdered,
          unitPriceCents: l.unitCostCents,
          discountPercent: 0,
          taxRateId: l.taxRateId,
          accountId: l.accountId,
          locationId: bc.locationId,
          subtotalCents: sub,
          taxCents: taxe,
          totalCents: sub + taxe,
        };
      });

      const subTot = lignesDoc.reduce((s, l) => s + l.subtotalCents, 0);
      const taxTot = lignesDoc.reduce((s, l) => s + l.taxCents, 0);
      const numFacture = `${entreprise.settings.billPrefix}-2026-${String(entreprise.purchaseDocuments.length + 1).padStart(4, '0')}`;
      const factureFourn: DocumentAchat = {
        id: identifiantSuivantMoteur('bill'),
        type: 'facture_fournisseur',
        number: numFacture,
        vendorId: bc.vendorId,
        purchaseOrderId: bc.id,
        locationId: bc.locationId,
        date,
        dueDate: avancerDateRecurrente(date, 'mensuel'),
        currency: bc.currency,
        exchangeRate: bc.exchangeRate,
        lines: lignesDoc,
        subtotalCents: subTot,
        taxTotalCents: taxTot,
        withholdingCents: 0,
        totalCents: subTot + taxTot,
        paidCents: 0,
        status: 'approuvée',
        notes: `Facture générée depuis bon de commande ${bc.number}`,
        createdAt: new Date().toISOString(),
      };

      const dejaRecu = bc.lines.some((l) => l.qtyReceived > 0);
      if (dejaRecu) {
        try {
          const je = comptabiliserFactureDepuisBonCommande({
            bill: factureFourn,
            po: bc,
            vendorName: fournisseur?.name || 'Fournisseur',
            accounts: entreprise.accounts,
            taxRates: entreprise.taxRates,
            periods: entreprise.fiscalPeriods,
            entryNumber: `AC-${date.slice(0, 4)}-${String(entreprise.journalEntries.length + 1).padStart(4, '0')}`,
            createdBy: etat.currentUserName,
          });
          factureFourn.journalEntryId = je.id;
          ctx.modifierEntrepriseActive((comp) => ({
            ...comp,
            purchaseDocuments: [factureFourn, ...comp.purchaseDocuments],
            purchaseOrders: (comp.purchaseOrders || []).map((p) =>
              p.id === bc.id ? { ...p, status: 'facturé', convertedBillId: factureFourn.id } : p
            ),
            journalEntries: ajouterEcritureScellee(comp.journalEntries, je),
            auditLogs: ajouterJournalAuditScelle(
              comp.auditLogs,
              ctx.creerAudit('création', 'Facture fournisseur (BC)', factureFourn.id, factureFourn.number, `Apurement BC ${bc.number}`)
            ),
          }), true);
          etat.afficherNotification({
            title: traduire('notifications.factureCreeeDepuisBc', {
              facture: numFacture,
              bc: bc.number,
            }),
            variant: 'succes',
            canUndo: true,
          });
          return { ok: true, billNumber: numFacture };
        } catch (err) {
          const notifDict = obtenirDictionnaire().notifications;
          const msg = err instanceof Error ? err.message : notifDict.erreurGenerique;
          etat.afficherNotification({
            title: notifDict.conversionImpossible,
            description: msg,
            variant: 'erreur',
          });
          return { ok: false, error: msg };
        }
      } else {
        const res = await etat.enregistrerDocumentAchat(factureFourn, true);
        if (!res.ok) return res;
        ctx.modifierEntrepriseActive((comp) => ({
          ...comp,
          purchaseOrders: (comp.purchaseOrders || []).map((p) =>
            p.id === bc.id ? { ...p, status: 'facturé', convertedBillId: factureFourn.id } : p
          ),
        }));
        return { ok: true, billNumber: numFacture };
      }
    },

    creerBonsCommandeReapprovisionnement: () => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const articlesBas = entreprise.products.filter(
        (p) => p.trackInventory && p.stockQty <= p.reorderPoint
      );
      if (articlesBas.length === 0) {
        const msg = obtenirDictionnaire().notifications.aucunArticleSeuilAlerte;
        etat.afficherNotification({ title: msg, variant: 'info' });
        return { ok: false, poCount: 0, error: msg };
      }
      const fournisseur = entreprise.vendors[0];
      if (!fournisseur) {
        return {
          ok: false,
          poCount: 0,
          error: obtenirDictionnaire().notifications.aucunFournisseurConfigure,
        };
      }

      const lignesBc = articlesBas.map((p) => ({
        id: identifiantSuivantMoteur('pol'),
        productId: p.id,
        description: p.name,
        qtyOrdered: Math.max(5, p.reorderPoint * 2 - p.stockQty),
        qtyReceived: 0,
        unitCostCents: p.purchaseCostCents || versCentimes(1_000),
        taxRateId: p.taxRateId || 'tax_tca10',
        accountId: p.inventoryAccountId || 'acc_1300',
      }));
      const sub = lignesBc.reduce((s, l) => s + l.qtyOrdered * l.unitCostCents, 0);
      const taxe = pourcentageDeCentimes(sub, 10);
      const bc: BonCommandeAchat = {
        id: identifiantSuivantMoteur('po'),
        number: `BC-2026-${String((entreprise.purchaseOrders || []).length + 19).padStart(4, '0')}`,
        vendorId: fournisseur.id,
        warehouseId: entreprise.warehouses?.[0]?.id,
        locationId: entreprise.locations?.[0]?.id,
        date: '2026-11-22',
        expectedDate: '2026-12-02',
        currency: entreprise.settings.primaryCurrency,
        exchangeRate: 1,
        lines: lignesBc,
        subtotalCents: sub,
        taxTotalCents: taxe,
        totalCents: sub + taxe,
        status: 'brouillon',
        notes: `Réapprovisionnement automatique (${articlesBas.length} article(s) sous seuil).`,
        createdAt: new Date().toISOString(),
      };
      etat.enregistrerBonCommande(bc);
      return { ok: true, poCount: 1 };
    },

    ajusterStockProduit: (produitId, deltaQuantite, motif) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const prod = entreprise.products.find((p) => p.id === produitId);
      if (!prod) return { ok: false, error: obtenirDictionnaire().notifications.produitIntrouvable };
      if (prod.stockQty + deltaQuantite < 0) {
        return { ok: false, error: obtenirDictionnaire().notifications.qteResultanteNegative };
      }
      const montantCentimes = Math.abs(deltaQuantite) * prod.purchaseCostCents;
      const compteStock = entreprise.accounts.find((a) => a.id === prod.inventoryAccountId) || entreprise.accounts[0];
      const compteCogs = entreprise.accounts.find((a) => a.id === prod.cogsAccountId) || entreprise.accounts[0];

      try {
        let je = null;
        if (montantCentimes > 0) {
          je = construireEcritureValidee({
            entryNumber: `OD-STK-${String(entreprise.journalEntries.length + 1).padStart(4, '0')}`,
            date: '2026-11-22',
            journal: 'OD',
            reference: `ADJ-${prod.sku}`,
            memo: `Ajustement stock (${motif}) — ${prod.name}`,
            lines: [
              {
                id: identifiantSuivantMoteur('jl'),
                accountId: deltaQuantite >= 0 ? compteStock.id : compteCogs.id,
                accountCode: deltaQuantite >= 0 ? compteStock.code : compteCogs.code,
                accountName: deltaQuantite >= 0 ? compteStock.name : compteCogs.name,
                description: motif,
                debitCents: montantCentimes,
                creditCents: 0,
                currency: entreprise.settings.primaryCurrency,
              },
              {
                id: identifiantSuivantMoteur('jl'),
                accountId: deltaQuantite >= 0 ? compteCogs.id : compteStock.id,
                accountCode: deltaQuantite >= 0 ? compteCogs.code : compteStock.code,
                accountName: deltaQuantite >= 0 ? compteCogs.name : compteStock.name,
                description: motif,
                debitCents: 0,
                creditCents: montantCentimes,
                currency: entreprise.settings.primaryCurrency,
              },
            ],
            sourceType: 'ajustement_stock',
            createdBy: etat.currentUserName,
            periods: entreprise.fiscalPeriods,
          });
        }

        ctx.modifierEntrepriseActive((comp) => ({
          ...comp,
          products: comp.products.map((p) =>
            p.id === produitId ? { ...p, stockQty: p.stockQty + deltaQuantite } : p
          ),
          inventoryMovements: [
            {
              id: identifiantSuivantMoteur('im'),
              date: '2026-11-22',
              productId: produitId,
              type: 'ajustement',
              qty: Math.abs(deltaQuantite),
              unitCostCents: prod.purchaseCostCents,
              totalCostCents: montantCentimes,
              reference: `ADJ-${prod.sku}`,
              reason: motif,
              journalEntryId: je?.id,
            },
            ...comp.inventoryMovements,
          ],
          journalEntries: je ? ajouterEcritureScellee(comp.journalEntries, je) : comp.journalEntries,
          auditLogs: ajouterJournalAuditScelle(
            comp.auditLogs,
            ctx.creerAudit(
              'modification',
              'Ajustement stock',
              prod.id,
              prod.sku,
              `${deltaQuantite >= 0 ? '+' : ''}${deltaQuantite} (${motif})`
            )
          ),
        }), true);
        etat.afficherNotification({
          title: obtenirDictionnaire().notifications.stockAjusteComptabilise,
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

    comptabiliserAjustementStockMulti: ({ date, reason, items }) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const mappes = items
        .map((it) => ({ product: entreprise.products.find((p) => p.id === it.productId), qtyDelta: it.qtyDelta }))
        .filter((x): x is { product: Produit; qtyDelta: number } => Boolean(x.product && x.qtyDelta !== 0));
      if (mappes.length === 0) {
        return { ok: false, error: obtenirDictionnaire().notifications.aucuneLigneAjustement };
      }

      try {
        const ref = `INV-ADJ-${String(entreprise.inventoryMovements.length + 1).padStart(4, '0')}`;
        const je = comptabiliserAjustementStockMultiLignes({
          date,
          reference: ref,
          reason: reason || 'Inventaire physique multi-lignes',
          items: mappes,
          accounts: entreprise.accounts,
          periods: entreprise.fiscalPeriods,
          entryNumber: `IM-${date.slice(0, 4)}-${String(entreprise.journalEntries.length + 1).padStart(4, '0')}`,
          createdBy: etat.currentUserName,
        });
        ctx.modifierEntrepriseActive((comp) => ({
          ...comp,
          products: comp.products.map((p) => {
            const adj = mappes.find((m) => m.product.id === p.id);
            return adj ? { ...p, stockQty: Math.max(0, p.stockQty + adj.qtyDelta) } : p;
          }),
          inventoryMovements: [
            ...mappes.map((m) => ({
              id: identifiantSuivantMoteur('im'),
              date,
              productId: m.product.id,
              type: 'ajustement' as const,
              qty: m.qtyDelta,
              unitCostCents: m.product.purchaseCostCents,
              totalCostCents: Math.round(Math.abs(m.qtyDelta) * m.product.purchaseCostCents),
              reference: ref,
              reason,
              journalEntryId: je.id,
            })),
            ...comp.inventoryMovements,
          ],
          journalEntries: ajouterEcritureScellee(comp.journalEntries, je),
          auditLogs: ajouterJournalAuditScelle(
            comp.auditLogs,
            ctx.creerAudit('validation', 'Ajustement stock multi-lignes', je.id, ref, `${mappes.length} articles`)
          ),
        }), true);
        etat.afficherNotification({
          title: traduire('notifications.ajustementMultiComptabilise', { count: mappes.length }),
          variant: 'succes',
          canUndo: true,
        });
        return { ok: true };
      } catch (err) {
        const notifDict = obtenirDictionnaire().notifications;
        const msg = err instanceof Error ? err.message : notifDict.erreurGenerique;
        etat.afficherNotification({
          title: notifDict.ajustementRefuse,
          description: msg,
          variant: 'erreur',
        });
        return { ok: false, error: msg };
      }
    },

    assemblerKitProduit: ({ kitId, qty, date }) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const kit = entreprise.products.find((p) => p.id === kitId);
      if (!kit) return { ok: false, error: obtenirDictionnaire().notifications.kitIntrouvable };
      try {
        const ref = `KIT-${String(entreprise.inventoryMovements.length + 1).padStart(4, '0')}`;
        const { entry, updatedProducts, unitKitCostCents } = comptabiliserAssemblageKit({
          kit,
          assembleQty: qty,
          products: entreprise.products,
          date,
          reference: ref,
          accounts: entreprise.accounts,
          periods: entreprise.fiscalPeriods,
          entryNumber: `IM-${date.slice(0, 4)}-${String(entreprise.journalEntries.length + 1).padStart(4, '0')}`,
          createdBy: etat.currentUserName,
        });
        ctx.modifierEntrepriseActive((comp) => ({
          ...comp,
          products: updatedProducts,
          inventoryMovements: [
            {
              id: identifiantSuivantMoteur('im'),
              date,
              productId: kit.id,
              type: 'assemblage',
              qty,
              unitCostCents: unitKitCostCents,
              totalCostCents: qty * unitKitCostCents,
              reference: ref,
              reason: `Assemblage kit (${qty} unités)`,
              journalEntryId: entry.id,
            },
            ...comp.inventoryMovements,
          ],
          journalEntries: ajouterEcritureScellee(comp.journalEntries, entry),
          auditLogs: ajouterJournalAuditScelle(
            comp.auditLogs,
            ctx.creerAudit('validation', 'Assemblage kit', kit.id, `${qty} × ${kit.name}`)
          ),
        }), true);
        etat.afficherNotification({
          title: traduire('notifications.kitAssemble', { qty, nom: kit.name }),
          variant: 'succes',
          canUndo: true,
        });
        return { ok: true };
      } catch (err) {
        const notifDict = obtenirDictionnaire().notifications;
        const msg = err instanceof Error ? err.message : notifDict.erreurGenerique;
        etat.afficherNotification({
          title: notifDict.assemblageImpossible,
          description: msg,
          variant: 'erreur',
        });
        return { ok: false, error: msg };
      }
    },

    comptabiliserLotDepenses: async (lignes) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const valides = lignes.filter((r) => r.vendorId && r.amountCents > 0);
      if (valides.length === 0) {
        return {
          ok: false,
          created: 0,
          error: obtenirDictionnaire().notifications.aucuneDepenseValide,
        };
      }

      let creees = 0;
      for (const r of valides) {
        const tr = entreprise.taxRates.find((t) => t.id === r.taxRateId);
        const taxe = pourcentageDeCentimes(r.amountCents, tr?.ratePercent || 0);
        const num = `DEP-LOT-${String(etat.obtenirEntrepriseActive().purchaseDocuments.length + 1).padStart(4, '0')}`;
        const pdoc: DocumentAchat = {
          id: identifiantSuivantMoteur('exp'),
          type: 'depense',
          number: num,
          vendorId: r.vendorId,
          date: r.date,
          dueDate: r.date,
          currency: entreprise.settings.primaryCurrency,
          exchangeRate: 1,
          paymentMethod: 'virement',
          bankAccountId: r.bankAccountId || entreprise.bankAccounts[0]?.id,
          lines: [
            {
              id: identifiantSuivantMoteur('pl'),
              description: r.description || 'Dépense par lot',
              quantity: 1,
              unitPriceCents: r.amountCents,
              discountPercent: 0,
              taxRateId: r.taxRateId,
              accountId: r.accountId || 'acc_6140',
              subtotalCents: r.amountCents,
              taxCents: taxe,
              totalCents: r.amountCents + taxe,
            },
          ],
          subtotalCents: r.amountCents,
          taxTotalCents: taxe,
          withholdingCents: 0,
          totalCents: r.amountCents + taxe,
          paidCents: r.amountCents + taxe,
          status: 'payée',
          createdAt: new Date().toISOString(),
        };
        const res = await etat.enregistrerDocumentAchat(pdoc, true);
        if (!res.ok) return { ok: false, created: creees, error: res.error };
        creees += 1;
      }
      return { ok: true, created: creees };
    },

    encaisserRemboursementFournisseur: ({
      vendorCreditId,
      bankAccountId,
      date,
      amountCents,
      reference,
    }) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const avoir = entreprise.purchaseDocuments.find(
        (d) => d.id === vendorCreditId && d.type === 'avoir_fournisseur'
      );
      const banque = entreprise.bankAccounts.find((b) => b.id === bankAccountId);
      if (!avoir || !banque) {
        return { ok: false, error: obtenirDictionnaire().notifications.avoirOuBanqueFournIntrouvable };
      }
      const fournisseur = entreprise.vendors.find((v) => v.id === avoir.vendorId);
      const dispo = Math.max(0, avoir.totalCents - (avoir.withholdingCents || 0) - avoir.paidCents);
      if (amountCents <= 0 || amountCents > dispo) {
        return { ok: false, error: obtenirDictionnaire().notifications.montantInvalideSoldeAvoir };
      }

      const taux =
        entreprise.exchangeRates.find((r) => r.currency === avoir.currency)?.rateToBase || 1;
      const montantBase = convertirCentimesVersBase(amountCents, taux);
      const compteBanqueGl =
        entreprise.accounts.find((a) => a.id === banque.glAccountId) || entreprise.accounts[0];
      const compteFourn =
        entreprise.accounts.find((a) => a.code === '2100') || entreprise.accounts[0];

      try {
        const je = construireEcritureValidee({
          entryNumber: `BQ-${date.slice(0, 4)}-${String(entreprise.journalEntries.length + 1).padStart(4, '0')}`,
          date,
          journal: 'BQ',
          reference: reference || `RMB-FRN-${avoir.number}`,
          memo: `Remboursement / Crédit carte fournisseur ${avoir.number} — ${fournisseur?.name || ''}`,
          lines: [
            {
              id: identifiantSuivantMoteur('jl'),
              accountId: compteBanqueGl.id,
              accountCode: compteBanqueGl.code,
              accountName: compteBanqueGl.name,
              description: `Encaissement remboursement ${avoir.number}`,
              debitCents: montantBase,
              creditCents: 0,
              currency: banque.currency,
            },
            {
              id: identifiantSuivantMoteur('jl'),
              accountId: compteFourn.id,
              accountCode: compteFourn.code,
              accountName: compteFourn.name,
              description: `Apurement avoir fournisseur ${avoir.number}`,
              debitCents: 0,
              creditCents: montantBase,
              currency: avoir.currency,
              contactId: avoir.vendorId,
            },
          ],
          sourceType: 'remboursement_fournisseur',
          sourceId: avoir.id,
          createdBy: etat.currentUserName,
          periods: entreprise.fiscalPeriods,
        });

        ctx.modifierEntrepriseActive((comp) => ({
          ...comp,
          purchaseDocuments: comp.purchaseDocuments.map((d) => {
            if (d.id !== avoir.id) return d;
            const nouveauPaye = d.paidCents + amountCents;
            const solde = nouveauPaye >= d.totalCents - (d.withholdingCents || 0);
            return {
              ...d,
              paidCents: nouveauPaye,
              status: solde ? 'payée' : 'partiellement_payée',
            };
          }),
          journalEntries: ajouterEcritureScellee(comp.journalEntries, je),
          bankTransactions: [
            {
              id: identifiantSuivantMoteur('bt'),
              bankAccountId: banque.id,
              date,
              description: `Crédit/Remboursement ${avoir.number} — ${fournisseur?.name || 'Fournisseur'}`,
              payeeName: fournisseur?.name || 'Fournisseur',
              amountCents,
              currency: banque.currency,
              status: 'catégorisée',
              matchedDocId: avoir.id,
              categoryAccountId: compteFourn.id,
              journalEntryId: je.id,
              reference: reference || avoir.number,
            },
            ...comp.bankTransactions,
          ],
          auditLogs: ajouterJournalAuditScelle(
            comp.auditLogs,
            ctx.creerAudit(
              'validation',
              'Remboursement fournisseur',
              avoir.id,
              avoir.number,
              `${montantBase} cts`
            )
          ),
        }), true);

        etat.afficherNotification({
          title: traduire('notifications.rembFournisseurEncaisse', { num: avoir.number }),
          variant: 'succes',
          canUndo: true,
        });
        return { ok: true };
      } catch (err) {
        const notifDict = obtenirDictionnaire().notifications;
        const msg = err instanceof Error ? err.message : notifDict.erreurComptable;
        etat.afficherNotification({
          title: notifDict.encaissementRefuse,
          description: msg,
          variant: 'erreur',
        });
        return { ok: false, error: msg };
      }
    },
  };
}
