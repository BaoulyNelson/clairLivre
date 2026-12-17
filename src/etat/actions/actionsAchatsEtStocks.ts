// ============================================================================
// ACTIONS ACHATS, FOURNISSEURS, BONS DE COMMANDE & STOCKS — CLAIRLIVRE
// ============================================================================

import { avancerDateRecurrente } from '../../moteur/moteurAvance';
import { identifiantSuivantMoteur } from '../../moteur/moteurComptable';
import type { DocumentAchat } from '../../types/comptabilite';
import { pourcentageDeCentimes } from '../../utilitaires/monnaie';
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
  | 'retournerBonCommandeFournisseur'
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
    enregistrerFournisseur: async (fournisseur) => {
      const etat = ctx.lireEtat();
      const notifDict = obtenirDictionnaire().notifications;
      const res = await clientApi.enregistrerFournisseurServeur(fournisseur);
      if (!res.ok) {
        etat.afficherNotification({
          title: notifDict.enregistrementRefuse,
          description: res.error || notifDict.erreurGenerique,
          variant: 'erreur',
        });
        return { ok: false, status: res.status, error: res.error };
      }
      await etat.initialiserDepuisApi();
      etat.afficherNotification({
        title: traduire('notifications.fournisseurEnregistre', { nom: fournisseur.name }),
        variant: 'succes',
      });
      return { ok: true, status: res.status };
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

    enregistrerPaiementFournisseur: async (paiement) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const notifDict = obtenirDictionnaire().notifications;
      const fournisseur = entreprise.vendors.find((v) => v.id === paiement.vendorId);
      const banque = entreprise.bankAccounts.find((b) => b.id === paiement.bankAccountId);
      if (!fournisseur || !banque) {
        return { ok: false, error: notifDict.fournisseurOuBanqueIntrouvable };
      }

      const res = await clientApi.enregistrerPaiementFournisseurServeur(paiement);
      if (!res.ok) {
        const msg = res.error || notifDict.erreurGenerique;
        etat.afficherNotification({
          title: notifDict.paiementRefuse,
          description: msg,
          variant: 'erreur',
        });
        return { ok: false, error: msg };
      }

      await etat.initialiserDepuisApi();
      etat.afficherNotification({
        title: traduire('notifications.paiementComptabilise', { num: res.number || paiement.number }),
        variant: 'succes',
      });
      return { ok: true };
    },

    enregistrerBonCommande: async (bc) => {
      const etat = ctx.lireEtat();
      const notifDict = obtenirDictionnaire().notifications;
      const res = await clientApi.enregistrerBonCommandeServeur(bc);
      if (!res.ok) {
        etat.afficherNotification({
          title: notifDict.enregistrementRefuse,
          description: res.error || notifDict.erreurGenerique,
          variant: 'erreur',
        });
        return { ok: false, status: res.status, error: res.error };
      }
      await etat.initialiserDepuisApi();
      etat.afficherNotification({
        title: traduire('notifications.bcEnregistre', { num: res.number || bc.number }),
        variant: 'succes',
      });
      return { ok: true, status: res.status };
    },

    receptionnerBonCommande: async ({ poId, date, warehouseId, receivedByLine }) => {
      const etat = ctx.lireEtat();
      const notifDict = obtenirDictionnaire().notifications;
      const res = await clientApi.receptionnerBonCommandeServeur({
        poId,
        date,
        warehouseId,
        receivedByLine,
      });
      if (!res.ok) {
        const msg = res.error || notifDict.erreurGenerique;
        etat.afficherNotification({
          title: notifDict.receptionRefusee,
          description: msg,
          variant: 'erreur',
        });
        return { ok: false, error: msg };
      }

      await etat.initialiserDepuisApi();
      etat.afficherNotification({
        title: traduire('notifications.receptionComptabilisee', { num: res.number || 'REC' }),
        variant: 'succes',
      });
      return { ok: true };
    },

    retournerBonCommandeFournisseur: async ({ poId, lineId, productId, quantity, date, warehouseId, reason }) => {
      const etat = ctx.lireEtat();
      const notifDict = obtenirDictionnaire().notifications;
      const res = await clientApi.retournerBonCommandeFournisseurServeur(poId, {
        lineId,
        productId,
        quantity,
        date,
        warehouseId,
        reason,
      });
      if (!res.ok) {
        const msg = res.error || notifDict.erreurGenerique;
        etat.afficherNotification({
          title: notifDict.enregistrementRefuse,
          description: msg,
          variant: 'erreur',
        });
        return { ok: false, error: msg };
      }
      await etat.initialiserDepuisApi();
      etat.afficherNotification({
        title: `Retour fournisseur ${res.returnNumber || ''} enregistré et comptabilisé`,
        variant: 'succes',
      });
      return { ok: true, returnNumber: res.returnNumber };
    },

    convertirBonCommandeEnFacture: async (poId, date) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const notifDict = obtenirDictionnaire().notifications;
      const bc = (entreprise.purchaseOrders || []).find((p) => p.id === poId);
      if (!bc) return { ok: false, error: notifDict.bcIntrouvable };

      const res = await clientApi.convertirBonCommandeEnFactureServeur(poId, date);
      if (!res.ok) {
        const msg = res.error || notifDict.erreurGenerique;
        etat.afficherNotification({
          title: notifDict.conversionImpossible,
          description: msg,
          variant: 'erreur',
        });
        return { ok: false, error: msg };
      }

      await etat.initialiserDepuisApi();
      etat.afficherNotification({
        title: traduire('notifications.factureCreeeDepuisBc', {
          facture: res.billNumber || '',
          bc: bc.number,
        }),
        variant: 'succes',
      });
      return { ok: true, billNumber: res.billNumber };
    },

    creerBonsCommandeReapprovisionnement: async () => {
      const etat = ctx.lireEtat();
      const notifDict = obtenirDictionnaire().notifications;
      const res = await clientApi.creerBonsReapprovisionnementServeur();
      if (!res.ok) {
        const msg = res.error || notifDict.aucunArticleSeuilAlerte;
        etat.afficherNotification({ title: msg, variant: 'info' });
        return { ok: false, poCount: 0, error: msg };
      }

      await etat.initialiserDepuisApi();
      etat.afficherNotification({
        title: traduire('notifications.bcEnregistre', { num: 'Réapprovisionnement' }),
        variant: 'succes',
      });
      return { ok: true, poCount: res.poCount || 1 };
    },

    ajusterStockProduit: async (produitId, deltaQuantite, motif) => {
      const etat = ctx.lireEtat();
      const notifDict = obtenirDictionnaire().notifications;
      const res = await clientApi.ajusterStockUnitaireServeur({
        productId: produitId,
        deltaQty: deltaQuantite,
        reason: motif,
      });
      if (!res.ok) {
        const msg = res.error || notifDict.erreurGenerique;
        etat.afficherNotification({
          title: notifDict.ajustementRefuse,
          description: msg,
          variant: 'erreur',
        });
        return { ok: false, error: msg };
      }

      await etat.initialiserDepuisApi();
      etat.afficherNotification({
        title: notifDict.stockAjusteComptabilise,
        variant: 'succes',
      });
      return { ok: true };
    },

    comptabiliserAjustementStockMulti: async ({ date, reason, items }) => {
      const etat = ctx.lireEtat();
      const notifDict = obtenirDictionnaire().notifications;
      const valides = items.filter((x) => x.productId && x.qtyDelta !== 0);
      if (valides.length === 0) {
        return { ok: false, error: notifDict.aucuneLigneAjustement };
      }

      const res = await clientApi.ajusterStockLotServeur({ date, reason, items: valides });
      if (!res.ok) {
        const msg = res.error || notifDict.erreurGenerique;
        etat.afficherNotification({
          title: notifDict.ajustementRefuse,
          description: msg,
          variant: 'erreur',
        });
        return { ok: false, error: msg };
      }

      await etat.initialiserDepuisApi();
      etat.afficherNotification({
        title: traduire('notifications.ajustementMultiComptabilise', { count: valides.length }),
        variant: 'succes',
      });
      return { ok: true };
    },

    assemblerKitProduit: async ({ kitId, qty, date }) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const notifDict = obtenirDictionnaire().notifications;
      const kit = entreprise.products.find((p) => p.id === kitId);
      if (!kit) return { ok: false, error: notifDict.kitIntrouvable };

      const res = await clientApi.assemblerKitServeur({ kitId, qty, date });
      if (!res.ok) {
        const msg = res.error || notifDict.erreurGenerique;
        etat.afficherNotification({
          title: notifDict.assemblageImpossible,
          description: msg,
          variant: 'erreur',
        });
        return { ok: false, error: msg };
      }

      await etat.initialiserDepuisApi();
      etat.afficherNotification({
        title: traduire('notifications.kitAssemble', { qty, nom: kit.name }),
        variant: 'succes',
      });
      return { ok: true };
    },

    comptabiliserLotDepenses: async (lignes) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const notifDict = obtenirDictionnaire().notifications;
      const lignesAvecMontant = lignes.filter((r) => r.vendorId && r.amountCents > 0);
      if (lignesAvecMontant.length === 0) {
        etat.afficherNotification({
          title: notifDict.aucuneDepenseValide,
          variant: 'erreur',
        });
        return {
          ok: false,
          created: 0,
          error: notifDict.aucuneDepenseValide,
        };
      }
      if (entreprise.bankAccounts.length === 0 || lignesAvecMontant.some((r) => !r.bankAccountId)) {
        const error = obtenirDictionnaire().modalesTx.encaissement.aucunCompteTresorerieConfigure;
        etat.afficherNotification({
          title: error,
          variant: 'erreur',
        });
        return { ok: false, created: 0, error };
      }
      const valides = lignesAvecMontant.filter(
        (r) =>
          r.accountId &&
          entreprise.accounts.some((account) => account.id === r.accountId && account.nature === 'charges') &&
          entreprise.bankAccounts.some((account) => account.id === r.bankAccountId)
      );
      if (valides.length !== lignesAvecMontant.length) {
        etat.afficherNotification({
          title: notifDict.erreurComptable,
          variant: 'erreur',
        });
        return { ok: false, created: 0, error: notifDict.erreurComptable };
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
          bankAccountId: r.bankAccountId,
          lines: [
            {
              id: identifiantSuivantMoteur('pl'),
              description: r.description || 'Dépense par lot',
              quantity: 1,
              unitPriceCents: r.amountCents,
              discountPercent: 0,
              taxRateId: r.taxRateId,
              accountId: r.accountId,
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
        if (!res.ok) {
          etat.afficherNotification({
            title: res.error || notifDict.erreurComptable,
            variant: 'erreur',
          });
          return { ok: false, created: creees, error: res.error };
        }
        creees += 1;
      }
      return { ok: true, created: creees };
    },

    encaisserRemboursementFournisseur: async ({
      vendorCreditId,
      bankAccountId,
      date,
      amountCents,
      reference,
    }) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const notifDict = obtenirDictionnaire().notifications;
      const avoir = entreprise.purchaseDocuments.find(
        (d) => d.id === vendorCreditId && d.type === 'avoir_fournisseur'
      );
      if (!avoir) {
        return { ok: false, error: notifDict.avoirOuBanqueFournIntrouvable };
      }

      const res = await clientApi.encaisserRemboursementFournisseurServeur({
        vendorCreditId,
        bankAccountId,
        date,
        amountCents,
        reference,
      });
      if (!res.ok) {
        const msg = res.error || notifDict.erreurComptable;
        etat.afficherNotification({
          title: notifDict.encaissementRefuse,
          description: msg,
          variant: 'erreur',
        });
        return { ok: false, error: msg };
      }

      await etat.initialiserDepuisApi();
      etat.afficherNotification({
        title: traduire('notifications.rembFournisseurEncaisse', { num: avoir.number }),
        variant: 'succes',
      });
      return { ok: true };
    },
  };
}
