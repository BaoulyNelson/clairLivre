// ============================================================================
// ACTIONS VENTES, CLIENTS, ENCAISSEMENTS & FACTURATION — CLAIRLIVRE
// ============================================================================

import { avancerDateRecurrente } from '../../moteur/moteurAvance';
import { identifiantSuivantMoteur } from '../../moteur/moteurComptable';
import type { ResultatSauvegardeApi } from '../../services/serviceDonnees';
import { clientApi } from '../../services/clientApi';
import type { DocumentVente } from '../../types/comptabilite';
import { pourcentageDeCentimes } from '../../utilitaires/monnaie';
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
  | 'dupliquerProduit'
  | 'actionGroupeeProduits'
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
    enregistrerClient: async (client) => {
      const etat = ctx.lireEtat();
      const notifDict = obtenirDictionnaire().notifications;
      const res = await clientApi.enregistrerClientServeur(client);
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
        title: traduire('notifications.clientEnregistre', { nom: client.name }),
        variant: 'succes',
      });
      return { ok: true, status: res.status };
    },

    enregistrerProduit: async (produit) => {
      const etat = ctx.lireEtat();
      const notifDict = obtenirDictionnaire().notifications;
      const res = await clientApi.enregistrerProduitServeur(produit);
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
        title: traduire('notifications.produitEnregistre', { nom: produit.name }),
        variant: 'succes',
      });
      return { ok: true, status: res.status, product: res.product || produit };
    },

    dupliquerProduit: async (produitId) => {
      const etat = ctx.lireEtat();
      const notifDict = obtenirDictionnaire().notifications;
      const res = await clientApi.dupliquerProduitServeur(produitId);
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
        title: traduire('notifications.produitEnregistre', {
          nom: res.product?.name || 'Copie',
        }),
        variant: 'succes',
      });
      return { ok: true, product: res.product };
    },

    actionGroupeeProduits: async (parametres) => {
      const etat = ctx.lireEtat();
      const notifDict = obtenirDictionnaire().notifications;
      const res = await clientApi.actionGroupeeProduitsServeur(parametres);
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
        title: `${res.updatedCount || parametres.productIds.length} produit(s) mis à jour`,
        variant: 'succes',
      });
      return { ok: true, updatedCount: res.updatedCount };
    },

    enregistrerDocumentVente: async (doc, validerEtComptabiliser, afficherSucces = true) => {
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
        if (afficherSucces) {
          ctx.lireEtat().afficherNotification({
            title: traduire('notifications.docEnregistre', {
              num: resultatServeur.number || docAEnregistrer.number,
            }),
            description: doitComptabiliser
              ? notifDict.ecritureGenereeEquilibree
              : notifDict.enregistreEnBrouillon,
            variant: 'succes',
          });
        }
        return {
          ok: true,
          id: resultatServeur.id,
          number: resultatServeur.number || docAEnregistrer.number,
        };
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
      const notifDict = obtenirDictionnaire().notifications;

      if (statut === 'annulée') {
        const res = await clientApi.annulerDocumentVenteServeur(docId);
        if (!res.ok) {
          etat.afficherNotification({
            title: notifDict.annulationRefusee,
            description: res.error || notifDict.erreurGenerique,
            variant: 'erreur',
          });
          return;
        }
        await etat.initialiserDepuisApi();
        etat.afficherNotification({
          title: traduire('notifications.docAnnuleExtourne', { num: cible.number }),
          variant: 'info',
        });
        return;
      }

      const res = await clientApi.marquerEnvoiDocumentVenteServeur(docId, statut);
      if (!res.ok) {
        etat.afficherNotification({
          title: notifDict.validationRefusee,
          description: res.error || notifDict.erreurGenerique,
          variant: 'erreur',
        });
        return;
      }
      await etat.initialiserDepuisApi();
      etat.afficherNotification({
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

      const notifDict = obtenirDictionnaire().notifications;
      const res = await clientApi.convertirDevisServeur(devisId);
      if (!res.ok) {
        etat.afficherNotification({
          title: notifDict.validationRefusee,
          description: res.error || notifDict.erreurComptable,
          variant: 'erreur',
        });
        return null;
      }

      await etat.initialiserDepuisApi();
      const docsMaj = ctx.lireEtat().obtenirEntrepriseActive().salesDocuments;
      const facture =
        docsMaj.find((d) => (res.id && d.id === res.id) || (res.number && d.number === res.number)) ||
        null;

      etat.afficherNotification({
        title: traduire('notifications.docEnregistre', {
          num: facture?.number || res.number || '',
        }),
        description: notifDict.ecritureGenereeEquilibree,
        variant: 'succes',
      });
      return facture;
    },

    radierCreanceIrrecouvrable: async (factureId) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const facture = entreprise.salesDocuments.find((d) => d.id === factureId);
      const notifDict = obtenirDictionnaire().notifications;
      if (!facture) return { ok: false, error: notifDict.factureIntrouvable };

      const res = await clientApi.radierCreanceServeur(factureId);
      if (!res.ok) {
        const message = res.error || notifDict.erreurGenerique;
        etat.afficherNotification({
          title: notifDict.validationRefusee,
          description: message,
          variant: 'erreur',
        });
        return { ok: false, error: message };
      }

      await etat.initialiserDepuisApi();
      etat.afficherNotification({
        title: traduire('notifications.creanceRadieeTitre', { num: facture.number }),
        variant: 'info',
      });
      return { ok: true };
    },

    enregistrerEncaissementClient: async (paiement, afficherSucces = true) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const client = entreprise.customers.find((cu) => cu.id === paiement.customerId);
      const banque = entreprise.bankAccounts.find((b) => b.id === paiement.bankAccountId);
      if (!client || !banque) {
        const message = obtenirDictionnaire().notifications.clientOuBanqueIntrouvable;
        etat.afficherNotification({
          title: obtenirDictionnaire().notifications.encaissementRefuse,
          description: message,
          variant: 'erreur',
        });
        return { ok: false, error: message };
      }

      try {
        const resultatServeur = await clientApi.encaisserClientServeur(paiement);
        if (!resultatServeur.ok) {
          throw new Error(resultatServeur.error || obtenirDictionnaire().notifications.erreurComptable);
        }
        await etat.initialiserDepuisApi();

        if (afficherSucces) {
          etat.afficherNotification({
            title: traduire('notifications.encaissementEnregistre', { num: paiement.number }),
            description: obtenirDictionnaire().notifications.glFactureBanqueMaj,
            variant: 'succes',
          });
        }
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
      const resVente = await etat.enregistrerDocumentVente(docRecu, true, false);
      if (!resVente.ok) return resVente;

      const docIdServeur = resVente.id || docRecu.id;
      const docNumServeur = resVente.number || docRecu.number;
      const netAPayer = Math.max(0, docRecu.totalCents - (docRecu.withholdingCents || 0));
      if (netAPayer > 0) {
        const resPaiement = await etat.enregistrerEncaissementClient(
          {
            id: identifiantSuivantMoteur('cpay'),
            number: `ENC-CPT-${String(etat.obtenirEntrepriseActive().customerPayments.length + 1).padStart(4, '0')}`,
            customerId: docRecu.customerId,
            date: docRecu.date,
            bankAccountId: compteBancaireId,
            method: methode,
            currency: docRecu.currency,
            exchangeRate: docRecu.exchangeRate,
            amountCents: netAPayer,
            allocations: [
              {
                documentId: docIdServeur,
                documentNumber: docNumServeur,
                amountCents: netAPayer,
              },
            ],
            reference: docNumServeur,
            notes: 'Encaissement comptoir immédiat',
            createdAt: new Date().toISOString(),
          },
          false
        );
        if (!resPaiement.ok) return resPaiement;
      }
      etat.afficherNotification({
        title:
          netAPayer > 0
            ? traduire('notifications.encaissementEnregistre', { num: docNumServeur })
            : traduire('notifications.docEnregistre', { num: docNumServeur }),
        description:
          netAPayer > 0
            ? obtenirDictionnaire().notifications.glFactureBanqueMaj
            : obtenirDictionnaire().notifications.ecritureGenereeEquilibree,
        variant: 'succes',
      });
      return { ok: true };
    },

    imputerAvoirSurFacture: async ({ creditNoteId, invoiceId, amountForeignCents }) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const notifDict = obtenirDictionnaire().notifications;
      const avoir = entreprise.salesDocuments.find(
        (d) => d.id === creditNoteId && d.type === 'note_credit'
      );
      const facture = entreprise.salesDocuments.find(
        (d) => d.id === invoiceId && d.type === 'facture'
      );
      if (!avoir || !facture) {
        return { ok: false, error: notifDict.avoirOuFactureIntrouvable };
      }

      const res = await clientApi.imputerAvoirServeur({
        creditNoteId,
        invoiceId,
        amountForeignCents,
      });
      if (!res.ok) {
        const msg = res.error || notifDict.aucunMontantImputer;
        etat.afficherNotification({
          title: notifDict.imputationRefusee,
          description: msg,
          variant: 'erreur',
        });
        return { ok: false, error: msg };
      }

      await etat.initialiserDepuisApi();
      etat.afficherNotification({
        title: traduire('notifications.avoirImpute', {
          avoir: avoir.number,
          facture: facture.number,
        }),
        variant: 'succes',
      });
      return { ok: true };
    },

    imputerAcompteSurFacture: async ({ depositPaymentId, invoiceId, amountForeignCents, date }) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const notifDict = obtenirDictionnaire().notifications;
      const acompte = entreprise.customerPayments.find((p) => p.id === depositPaymentId);
      const facture = entreprise.salesDocuments.find(
        (d) => d.id === invoiceId && d.type === 'facture'
      );
      if (!acompte || !facture) {
        return { ok: false, error: notifDict.acompteOuFactureIntrouvable };
      }

      const res = await clientApi.imputerAcompteServeur({
        depositPaymentId,
        invoiceId,
        amountForeignCents,
        date,
      });
      if (!res.ok) {
        const msg = res.error || notifDict.erreurGenerique;
        etat.afficherNotification({
          title: notifDict.imputationRefusee,
          description: msg,
          variant: 'erreur',
        });
        return { ok: false, error: msg };
      }

      await etat.initialiserDepuisApi();
      etat.afficherNotification({
        title: traduire('notifications.acompteImpute', {
          acompte: acompte.number,
          facture: facture.number,
        }),
        variant: 'succes',
      });
      return { ok: true };
    },

    comptabiliserLotFacturesVente: async (lignes) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const notifDict = obtenirDictionnaire().notifications;
      const valides = lignes.filter((r) => r.customerId && r.amountCents > 0);
      if (valides.length === 0) {
        etat.afficherNotification({
          title: notifDict.aucuneLigneFacturer,
          variant: 'erreur',
        });
        return {
          ok: false,
          created: 0,
          error: notifDict.aucuneLigneFacturer,
        };
      }
      const compteVente =
        entreprise.accounts.find((account) => account.code === '4120' && account.nature === 'produits') ||
        entreprise.accounts.find((account) => account.code.startsWith('41') && account.nature === 'produits');
      if (!compteVente) {
        etat.afficherNotification({
          title: notifDict.erreurComptable,
          variant: 'erreur',
        });
        return { ok: false, created: 0, error: notifDict.erreurComptable };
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
              accountId: compteVente.id,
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

    enregistrerRemboursementClient: async ({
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
      const notifDict = obtenirDictionnaire().notifications;
      const res = await clientApi.rembourserClientServeur({
        customerId,
        creditNoteId,
        bankAccountId,
        date,
        amountCents,
        method,
        reference,
        notes,
      });
      if (!res.ok) {
        const msg = res.error || notifDict.erreurComptable;
        etat.afficherNotification({
          title: notifDict.remboursementRefuse,
          description: msg,
          variant: 'erreur',
        });
        return { ok: false, error: msg };
      }

      await etat.initialiserDepuisApi();
      etat.afficherNotification({
        title: traduire('notifications.remboursementComptabilise', {
          num: res.refundNumber || reference || 'RMB',
        }),
        description: notifDict.glClientBanqueMaj,
        variant: 'succes',
      });
      return { ok: true };
    },

    enregistrerOpportuniteCrm: async (opportunite) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const notifDict = obtenirDictionnaire().notifications;
      const existe = (entreprise.crmOpportunities || []).some((o) => o.id === opportunite.id);
      const res = await clientApi.enregistrerOpportuniteCrmServeur(opportunite, existe);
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
        title: traduire('notifications.opportuniteEnregistree', { titre: opportunite.title }),
        variant: 'succes',
      });
      return { ok: true };
    },

    convertirOpportuniteEnDevis: async (opportuniteId) => {
      const etat = ctx.lireEtat();
      const notifDict = obtenirDictionnaire().notifications;
      const res = await clientApi.convertirOpportuniteEnDevisServeur(opportuniteId);
      if (!res.ok) {
        etat.afficherNotification({
          title: notifDict.actionImpossible,
          description: res.error || notifDict.erreurGenerique,
          variant: 'erreur',
        });
        return null;
      }
      await etat.initialiserDepuisApi();
      const docs = ctx.lireEtat().obtenirEntrepriseActive().salesDocuments;
      const devis =
        docs.find(
          (d) =>
            (res.devis?.id && d.id === res.devis.id) ||
            (res.devis?.number && d.number === res.devis.number)
        ) ||
        res.devis ||
        null;
      etat.afficherNotification({
        title: traduire('notifications.devisCreeDepuisOpp', { num: devis?.number || '' }),
        variant: 'succes',
      });
      return devis;
    },

    enregistrerContratClient: async (contrat) => {
      const etat = ctx.lireEtat();
      const entreprise = etat.obtenirEntrepriseActive();
      const notifDict = obtenirDictionnaire().notifications;
      const existe = (entreprise.crmContracts || []).some((c) => c.id === contrat.id);
      const res = await clientApi.enregistrerContratClientServeur(contrat, existe);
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
        title: traduire('notifications.contratEnregistre', { num: contrat.number }),
        variant: 'succes',
      });
      return { ok: true };
    },

    ajouterAvisClient: async (avis) => {
      const etat = ctx.lireEtat();
      const notifDict = obtenirDictionnaire().notifications;
      const res = await clientApi.ajouterAvisClientServeur(avis);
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
        title: traduire('notifications.avisAjoute', { note: avis.rating }),
        variant: 'succes',
      });
      return { ok: true };
    },

    basculerPublicationAvisClient: async (avisId) => {
      const etat = ctx.lireEtat();
      const notifDict = obtenirDictionnaire().notifications;
      const res = await clientApi.basculerPublicationAvisClientServeur(avisId);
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
      return { ok: true };
    },
  };
}
