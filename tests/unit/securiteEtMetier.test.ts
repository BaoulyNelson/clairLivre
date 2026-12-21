import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  construireLienActivationInvitation,
  extraireDestinatairesDepuisTableur,
  parserDestinatairesInvitations,
  statutEffectifInvitation,
  validerDestinatairesInvitations,
} from '../../src/utilitaires/invitationsMasse';
import {
  estIpPubliqueRoutable,
  validerUrlIntegrationExterne,
} from '../../src/utilitaires/securiteUrl';
import {
  calculerDevisSouscription,
  construirePlansAbonnementParDefaut,
  creerAbonnementInitial,
  doitEnvoyerEmailJourJ,
  estAbonnementVerrouille,
  evaluerEssaiDejaUtiliseLocal,
  evaluerExpirationAbonnement,
  formaterCompteAReboursMs,
  normaliserEmailCanonique,
  normaliserNifComparaison,
  obtenirAlertePreExpiration,
  resoudreChoixDepuisLegacy,
  verifierAccesFonctionnalite,
} from '../../src/services/serviceAbonnement';
import {
  analyserEtValiderLignesImportMassePaie,
  estDateIsoCalendaireValide,
} from '../../src/utilitaires/importMassePaie';
import {
  analyserCsvProduitsTexte,
  codesBarresEquivalents,
  construireCode128Interne,
  construireCodeBarreParFormat,
  construireCodeLibreInterne,
  construireEan13Interne,
  construireUpcaInterne,
  estEan13Valide,
  estScanDoublonRapide,
  estUpcaValide,
  validerEtNormaliserCodeBarre,
  validerLignesImportClient,
} from '../../src/utilitaires/codesBarres';
import { trierProduitsChronoDecroissant } from '../../src/utilitaires/produits';
import type { DossierEntreprise, Produit } from '../../src/types/comptabilite';

describe('Invitations massives & suivi statuts', () => {
  it('parse formats multi-lignes, virgules et Nom <email>', () => {
    const parsed = parserDestinatairesInvitations(
      'Alice <alice@test.com>; bob@test.com\n"Marc Antoine" <marc@test.com>'
    );
    assert.equal(parsed.length, 3);
    assert.deepEqual(parsed[0], { recipientName: 'Alice', email: 'alice@test.com' });
    assert.deepEqual(parsed[1], { email: 'bob@test.com' });
    assert.deepEqual(parsed[2], { recipientName: 'Marc Antoine', email: 'marc@test.com' });
  });

  it('extrait et valide tableur tout en rejetant doublons, invalides et membres existants', () => {
    const tableur = extraireDestinatairesDepuisTableur([
      { Email: 'nouveau@corp.com', Nom: 'Nouveau Membre', Role: 'Comptable' },
      { Email: 'nouveau@corp.com', Nom: 'Doublon' },
      { Email: 'membre@corp.com', Nom: 'Membre Actif' },
      { Email: 'invite@corp.com', Nom: 'Déjà invité' },
      { Email: 'pas-un-email', Nom: 'Invalide' },
    ]);

    const { valides, rejetes } = validerDestinatairesInvitations(
      tableur,
      [{ email: 'membre@corp.com', isActive: true }],
      [
        {
          email: 'invite@corp.com',
          status: 'en_attente',
          expiresAt: '2099-01-01T00:00:00.000Z',
        },
      ],
      Date.parse('2026-06-01T00:00:00.000Z')
    );

    assert.equal(valides.length, 1);
    assert.equal(valides[0].email, 'nouveau@corp.com');
    assert.equal(rejetes.length, 4);
    assert.deepEqual(
      rejetes.map((r) => r.reasonCode),
      ['duplicate_input', 'already_member', 'already_invited', 'invalid_email']
    );
  });

  it('calcule automatiquement le statut expirée et génère un lien d’activation propre', () => {
    const statut = statutEffectifInvitation(
      { status: 'en_attente', expiresAt: '2026-01-01T00:00:00.000Z' },
      Date.parse('2026-06-01T00:00:00.000Z')
    );
    assert.equal(statut, 'expirée');
    assert.equal(
      construireLienActivationInvitation('INV-XYZ', 'https://clairlivre.app/'),
      'https://clairlivre.app/?invitation=INV-XYZ#acces-espace'
    );
  });
});

describe('Sécurité URL / protection SSRF intégrations', () => {
  it('bloque toutes les cibles privées, loopback, métadonnées cloud et protocoles non HTTP', () => {
    const bloquees = [
      'http://127.0.0.1:8000/api',
      'http://localhost:3000/hook',
      'https://10.0.0.5/secret',
      'https://172.16.4.2/internal',
      'https://192.168.1.1/admin',
      'http://169.254.169.254/latest/meta-data/',
      'http://metadata.google.internal/computeMetadata/v1/',
      'https://[::1]/local',
      'https://[::ffff:127.0.0.1]/v4mapped',
      'https://[fc00::1]/ula',
      'https://user:pass@api.example.com/hook',
      'ftp://files.example.com/export',
    ];
    for (const url of bloquees) {
      const res = validerUrlIntegrationExterne(url);
      assert.equal(res.ok, false, `L'URL ${url} aurait dû être bloquée`);
    }

    assert.equal(estIpPubliqueRoutable('127.0.0.1'), false);
    assert.equal(estIpPubliqueRoutable('::ffff:10.0.0.1'), false);
    assert.equal(estIpPubliqueRoutable('8.8.8.8'), true);
  });

  it('autorise une URL HTTPS publique valide', () => {
    const res = validerUrlIntegrationExterne('https://api.stripe.com/v1/health');
    assert.equal(res.ok, true);
  });
});

describe('Verrouillage strict en_attente_paiement', () => {
  it('verrouille les fonctionnalités quand le statut est en_attente_paiement', () => {
    const plans = construirePlansAbonnementParDefaut('2026-01-01T00:00:00.000Z', 'USD').map((p) =>
      p.code === 'pro' ? { ...p, monthlyPriceCents: 1900 } : p
    );
    const planPro = plans.find((p) => p.code === 'pro')!;
    const devisRes = calculerDevisSouscription({
      plan: planPro,
      modality: 'achat',
      billingCycle: 'mensuel',
      nowIso: '2026-01-01T00:00:00.000Z',
    });
    assert.equal(devisRes.ok, true);
    if (!devisRes.ok) return;

    const { subscription: subPending } = creerAbonnementInitial({
      companyId: 'comp_1',
      plan: planPro,
      devis: devisRes.devis,
      actorName: 'Test Owner',
      nowIso: '2026-01-01T00:00:00.000Z',
    });
    assert.equal(subPending.status, 'en_attente_paiement');
    assert.equal(estAbonnementVerrouille(subPending), true);

    const dossier = {
      settings: { id: 'comp_1', name: 'Test', primaryCurrency: 'USD' },
      subscription: subPending,
      users: [],
    } as unknown as DossierEntreprise;

    const acces = verifierAccesFonctionnalite(dossier, plans, 'payroll');
    assert.equal(acces.allowed, false);
  });
});

describe('Verrouillage anti-abus de l’essai gratuit unique', () => {
  it('normalise les alias courriels Gmail et ignore les NIF factices', () => {
    assert.equal(
      normaliserEmailCanonique('Jean.Dupont+essai2@googlemail.com'),
      'jeandupont@gmail.com'
    );
    assert.equal(
      normaliserEmailCanonique('alice+tag@entreprise.ht'),
      'alice@entreprise.ht'
    );
    assert.equal(normaliserNifComparaison('À compléter'), '');
    assert.equal(normaliserNifComparaison('000-000-000-0'), '');
    assert.equal(normaliserNifComparaison('007-921-114-5'), '0079211145');
  });

  it('configure Gratuit limité comme essai unique de 30 jours et verrouille définitivement après expiration', () => {
    const plans = construirePlansAbonnementParDefaut('2026-01-01T00:00:00.000Z', 'USD');
    const planGratuit = plans.find((p) => p.code === 'gratuit_limite')!;
    const planPro = plans.find((p) => p.code === 'pro')!;

    // Formule Pro PME : aucun essai gratuit autorisé
    assert.equal(planPro.trialEligible, false);
    assert.equal(planPro.trialDurationDays, 0);
    const devisProEssai = calculerDevisSouscription({
      plan: planPro,
      modality: 'essai',
      billingCycle: 'mensuel',
      nowIso: '2026-01-01T00:00:00.000Z',
    });
    assert.equal(devisProEssai.ok, false);

    // Gratuit limité : essai unique de 30 jours avec date d'expiration explicite
    assert.equal(planGratuit.trialEligible, true);
    assert.equal(planGratuit.trialDurationDays, 30);
    const devisRes = calculerDevisSouscription({
      plan: planGratuit,
      modality: 'gratuit',
      billingCycle: 'aucun',
      nowIso: '2026-01-01T00:00:00.000Z',
    });
    assert.equal(devisRes.ok, true);
    if (!devisRes.ok) return;
    assert.equal(devisRes.devis.trialDays, 30);
    assert.equal(devisRes.devis.trialEndDate, '2026-01-31T00:00:00.000Z');
    assert.equal(devisRes.devis.endOrRenewalDate, '2026-01-31T00:00:00.000Z');

    const { subscription: subGratuit } = creerAbonnementInitial({
      companyId: 'comp_trial',
      plan: planGratuit,
      devis: devisRes.devis,
      actorName: 'Owner',
      nowIso: '2026-01-01T00:00:00.000Z',
    });
    assert.equal(subGratuit.status, 'essai');
    assert.equal(subGratuit.planCode, 'gratuit_limite');
    assert.equal(subGratuit.hasUsedTrial, true);
    assert.equal(subGratuit.trialUsedAt, '2026-01-01T00:00:00.000Z');
    assert.equal(subGratuit.trialEndAt, '2026-01-31T00:00:00.000Z');
    assert.equal(estAbonnementVerrouille(subGratuit, '2026-01-15T00:00:00.000Z'), false);
    assert.equal(estAbonnementVerrouille(subGratuit, '2026-01-31T00:00:01.000Z'), true);

    const exp = evaluerExpirationAbonnement({
      subscription: subGratuit,
      nowIso: '2026-02-01T00:00:00.000Z',
    });
    assert.equal(exp.changed, true);
    assert.equal(exp.subscription.status, 'expire');
    assert.equal(exp.subscription.hasUsedTrial, true);
    assert.equal(exp.subscription.trialUsedAt, '2026-01-01T00:00:00.000Z');

    const eligExp = evaluerEssaiDejaUtiliseLocal({ subscription: exp.subscription });
    assert.equal(eligExp.eligible, false);
    assert.equal(eligExp.alreadyUsed, true);
  });

  it('refuse la relance si l’historique ou le serveur indique un essai consommé', () => {
    const subSansEssai = {
      id: 'sub_comp_free',
      companyId: 'comp_free',
      planCode: 'gratuit_limite',
      planNameSnapshot: 'Gratuit limité',
      status: 'gratuit' as const,
      modality: 'gratuit' as const,
      billingCycle: 'aucun' as const,
      unitPriceCentsSnapshot: 0,
      currencySnapshot: 'USD',
      trialDaysSnapshot: 0,
      startedAt: '2026-02-01T00:00:00.000Z',
      trialStartAt: null,
      trialEndAt: null,
      currentPeriodStart: '2026-02-01T00:00:00.000Z',
      currentPeriodEnd: null,
      nextBillingAt: null,
      autoRenew: false,
      cancelAtPeriodEnd: false,
      cancelledAt: null,
      expirationNotifiedAt: null,
      updatedAt: '2026-02-01T00:00:00.000Z',
    };
    assert.equal(evaluerEssaiDejaUtiliseLocal({ subscription: subSansEssai }).eligible, true);

    const paiementProExpireSansEssai = {
      ...subSansEssai,
      planCode: 'pro',
      status: 'expire' as const,
      modality: 'achat' as const,
    };
    assert.equal(
      evaluerEssaiDejaUtiliseLocal({ subscription: paiementProExpireSansEssai }).eligible,
      true
    );

    const paiementProActif = {
      ...paiementProExpireSansEssai,
      status: 'actif' as const,
    };
    const dossierPaye = evaluerEssaiDejaUtiliseLocal({
      subscription: paiementProActif,
    });
    assert.equal(dossierPaye.eligible, false);
    assert.equal(dossierPaye.alreadyUsed, false);
    assert.equal(dossierPaye.reason, 'paid_subscription');

    const viaHist = evaluerEssaiDejaUtiliseLocal({
      subscription: subSansEssai,
      history: [
        {
          id: 'h1',
          companyId: 'comp_free',
          subscriptionId: subSansEssai.id,
          action: 'essai_demarre',
          newPlanCode: 'gratuit_limite',
          newStatus: 'essai',
          newCycle: 'aucun',
          amountCents: 0,
          currency: 'USD',
          actorName: 'Owner',
          reason: 'Essai initial',
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    });
    assert.equal(viaHist.eligible, false);
    assert.equal(viaHist.reason, 'history_used');

    const viaServeur = evaluerEssaiDejaUtiliseLocal({
      subscription: subSansEssai,
      serverEligibility: {
        eligible: false,
        alreadyUsed: true,
        reason: 'owner_account_used',
        scope: 'account',
        usedAt: '2026-01-01T00:00:00.000Z',
        message: 'Déjà consommé sur un autre dossier',
      },
    });
    assert.equal(viaServeur.eligible, false);
    assert.equal(viaServeur.scope, 'account');
  });

  it('résout Gratuit limité par défaut et force achat direct sur Formule Pro PME (sans essai)', () => {
    assert.deepEqual(resoudreChoixDepuisLegacy({}), {
      planCode: 'gratuit_limite',
      modality: 'gratuit',
      billingCycle: 'aucun',
    });
    assert.deepEqual(resoudreChoixDepuisLegacy({ planCode: 'pro', modality: 'essai' }), {
      planCode: 'pro',
      modality: 'achat',
      billingCycle: 'mensuel',
    });
    assert.deepEqual(resoudreChoixDepuisLegacy({ planCode: 'pro', billingCycle: 'annuel' }), {
      planCode: 'pro',
      modality: 'achat',
      billingCycle: 'annuel',
    });
    assert.deepEqual(resoudreChoixDepuisLegacy({ planTier: 'essai_30j' }), {
      planCode: 'gratuit_limite',
      modality: 'gratuit',
      billingCycle: 'aucun',
    });
  });
});

describe('Import massif employés, prestataires & notes de frais', () => {
  const ctx = {
    primaryCurrency: 'USD',
    todayIso: '2026-11-22',
    employees: [
      {
        id: 'emp_1',
        code: 'EMP-01',
        firstName: 'Jean',
        lastName: 'Pierre',
        email: 'jean@corp.com',
        isActive: true,
      },
    ],
    vendors: [
      {
        id: 'vnd_1',
        code: 'PRES-01',
        name: 'Fournisseur Existant',
        email: 'fourn@corp.com',
        nif: '111-222',
        isContractor: true,
      },
    ],
    accounts: [
      { id: 'acc_6150', code: '6150', name: 'Déplacements', nature: 'charges' as const, isActive: true },
    ],
    taxRates: [
      { id: 'tax_0', name: 'Exonéré 0%', ratePercent: 0, isWithholding: false, isActive: true },
      { id: 'tax_10', name: 'TCA 10%', ratePercent: 10, isWithholding: false, isActive: true },
    ],
    projects: [{ id: 'prj_1', code: 'PRJ-01', name: 'Audit Client' }],
  };

  it('valide les employés et rejette doublons, dates calendaires invalides et salaires <= 0', () => {
    assert.equal(estDateIsoCalendaireValide('2026-02-30'), false);
    assert.equal(estDateIsoCalendaireValide('2026-11-22'), true);

    const lignes = analyserEtValiderLignesImportMassePaie(
      'employes',
      [
        {
          code: 'EMP-02',
          first_name: 'Marie',
          last_name: 'Claire',
          email: 'marie@corp.com',
          hire_date: '2026-10-01',
          contract_type: 'CDI',
          base_salary: '1400',
          transport_allowance: '50',
          payment_method: 'virement',
        },
        {
          code: 'EMP-01', // doublon existant
          first_name: 'Dup',
          last_name: 'Test',
          email: 'invalide',
          hire_date: '2026-02-31',
          contract_type: 'INVALID',
          base_salary: '-10',
        },
      ],
      ctx
    );

    assert.equal(lignes[0].isValid, true);
    assert.equal(lignes[1].isValid, false);
    assert.ok(lignes[1].errors.code);
    assert.ok(lignes[1].errors.email);
    assert.ok(lignes[1].errors.hireDate);
    assert.ok(lignes[1].errors.contractType);
    assert.ok(lignes[1].errors.baseSalary);
  });

  it('valide les prestataires et calcule correctement HT + taxe des notes de frais', () => {
    const prest = analyserEtValiderLignesImportMassePaie(
      'prestataires',
      [
        { name: 'Studio Nova', email: 'nova@studio.com', payment_terms_days: '15', subject_to_withholding: 'oui' },
        { name: 'Fournisseur Existant', email: 'nouveau@x.com' },
      ],
      ctx
    );
    assert.equal(prest[0].isValid, true);
    assert.equal(prest[1].isValid, false);
    assert.ok(prest[1].errors.name);

    const ndf = analyserEtValiderLignesImportMassePaie(
      'notes_frais',
      [
        {
          employee_ref: 'EMP-01',
          date: '2026-11-15',
          description: 'Taxi mission client',
          account_code: '6150',
          tax_rate: '10%',
          amount_ht: '100.00',
          project_code: 'PRJ-01',
        },
        {
          employee_ref: 'INCONNU',
          date: '2026-11-15',
          description: 'X',
          amount_ht: '0',
        },
      ],
      ctx
    );
    assert.equal(ndf[0].isValid, true);
    assert.equal(ndf[0].resolvedMeta?.subtotalCents, 10000);
    assert.equal(ndf[0].resolvedMeta?.taxCents, 1000);
    assert.equal(ndf[0].resolvedMeta?.totalCents, 11000);
    assert.equal(ndf[0].resolvedMeta?.projectId, 'prj_1');
    assert.equal(ndf[1].isValid, false);
    assert.ok(ndf[1].errors.employeeRef);
    assert.ok(ndf[1].errors.amountHt);
  });
});

describe('Gestion des codes-barres produits & POS', () => {
  it('valide EAN-13, UPC-A, ISBN-13, préserve les zéros initiaux et rejette clés fausses / nombres', () => {
    const eanOk = validerEtNormaliserCodeBarre('0012-3456 78905');
    assert.equal(eanOk.valide, true);
    assert.equal(eanOk.code, '0012345678905');
    assert.equal(eanOk.type, 'EAN13');
    assert.equal(estEan13Valide('0012345678905'), true);

    const eanBad = validerEtNormaliserCodeBarre('0012345678904');
    assert.equal(eanBad.valide, false);
    assert.match(eanBad.erreur || '', /Clé de contrôle/);

    // Contournement explicite INTERNE autorisé
    const interne = validerEtNormaliserCodeBarre('0012345678904', 'INTERNE');
    assert.equal(interne.valide, true);
    assert.equal(interne.type, 'INTERNE');

    // UPC-A réel (748378001112) + équivalence EAN-13 avec 0 devant
    const upcOk = validerEtNormaliserCodeBarre('7 48378 00111 2');
    assert.equal(upcOk.valide, true);
    assert.equal(upcOk.code, '748378001112');
    assert.equal(upcOk.type, 'UPC_A');
    assert.equal(estUpcaValide('748378001112'), true);
    assert.equal(codesBarresEquivalents('748378001112', '0748378001112'), true);

    // Rejet float / notation scientifique Excel
    assert.equal(validerEtNormaliserCodeBarre(12345678905.0).valide, false);
    assert.equal(validerEtNormaliserCodeBarre('3.01762E+12').valide, false);
    assert.equal(validerEtNormaliserCodeBarre('748378001112.0').valide, false);
  });

  it('convertit ISBN-10 (dont X final) en ISBN-13 et génère EAN-13 internes préfixe 20 valides', () => {
    const isbn1 = validerEtNormaliserCodeBarre('0-306-40615-2');
    assert.equal(isbn1.valide, true);
    assert.equal(isbn1.code, '9780306406157');
    assert.equal(isbn1.type, 'ISBN13');
    assert.equal(isbn1.convertiDepuisIsbn10, true);

    const isbnX = validerEtNormaliserCodeBarre('0-8044-2957-x');
    assert.equal(isbnX.valide, true);
    assert.equal(isbnX.code, '9780804429573');
    assert.equal(codesBarresEquivalents('080442957X', '9780804429573'), true);

    const gen1 = construireEan13Interne(1);
    const gen50 = construireEan13Interne(50);
    assert.equal(gen1.startsWith('20'), true);
    assert.equal(estEan13Valide(gen1), true);
    assert.equal(estEan13Valide(gen50), true);
    assert.notEqual(gen1, gen50);

    const upcGen = construireCodeBarreParFormat(1, 'UPC_A');
    assert.equal(upcGen.type, 'UPC_A');
    assert.equal(upcGen.code.length, 12);
    assert.equal(upcGen.code, construireUpcaInterne(1));
    assert.equal(estUpcaValide(upcGen.code), true);
    assert.equal(validerEtNormaliserCodeBarre(upcGen.code, 'UPC_A', 'GENERE').valide, true);

    const c128Gen = construireCodeBarreParFormat(7, 'CODE128');
    assert.equal(c128Gen.type, 'CODE128');
    assert.equal(c128Gen.code, construireCode128Interne(7));
    assert.equal(c128Gen.code, 'CL000007');
    assert.equal(validerEtNormaliserCodeBarre(c128Gen.code, 'CODE128', 'GENERE').valide, true);

    const intGen = construireCodeBarreParFormat(9, 'INTERNE');
    assert.equal(intGen.type, 'INTERNE');
    assert.equal(intGen.code, construireCodeLibreInterne(9));
    assert.equal(intGen.code, 'INT000009');
    assert.equal(validerEtNormaliserCodeBarre(intGen.code, 'INTERNE', 'GENERE').valide, true);

    const autoGen = construireCodeBarreParFormat(3, '');
    assert.equal(autoGen.type, 'EAN13');
    assert.equal(autoGen.code.length, 13);
    assert.equal(estEan13Valide(autoGen.code), true);

    assert.throws(() => construireCodeBarreParFormat(1, 'ISBN13'), /ISBN/);
  });

  it('filtre les doubles scans identiques sous 300 ms et accepte au-delà', () => {
    const dernier = { code: '748378001112', timestamp: 10_000 };
    assert.equal(estScanDoublonRapide(dernier, '748378001112', 10_150), true);
    assert.equal(estScanDoublonRapide(dernier, '0748378001112', 10_299), true);
    assert.equal(estScanDoublonRapide(dernier, '748378001112', 10_300), false);
    assert.equal(estScanDoublonRapide(dernier, '3017620422003', 10_050), false);
  });

  it('analyse CSV produits en texte strict, conserve les zéros initiaux et détecte les doublons', () => {
    const csv =
      'Nom;Code-barres;Prix vente;Stock\n' +
      'Eau minérale;0012345678905;75,50;24\n' +
      'Doublon fichier;0012345678905;75;2\n' +
      'Doublon base;0748378001112;450;1\n' +
      'Clé invalide;0012345678909;30;1\n' +
      'Confiture maison;;300;8\n';
    const brutes = analyserCsvProduitsTexte(csv);
    assert.equal(brutes.length, 5);
    assert.equal(brutes[0].barcode, '0012345678905');

    const existants = [
      { id: 'p1', sku: 'GEL-1', name: 'Gel Olive', barcode: '748378001112' },
    ] as unknown as Produit[];
    const apercu = validerLignesImportClient(brutes, existants, true);
    assert.equal(apercu[0].statut, 'valide');
    assert.equal(apercu[0].codeNormalise, '0012345678905');
    assert.equal(apercu[1].statut, 'erreur');
    assert.equal(apercu[2].statut, 'erreur'); // UPC-A <-> EAN-13 doublon base !
    assert.equal(apercu[3].statut, 'erreur');
    assert.equal(apercu[4].statut, 'a_generer');
  });
});

describe('Alertes d’échéance multi-forfaits, compte à rebours 24 h et email Jour-J', () => {
  const plans = construirePlansAbonnementParDefaut('2026-01-01T00:00:00.000Z', 'USD').map((p) =>
    p.code === 'pro'
      ? { ...p, monthlyPriceCents: 1900, annualPriceCents: 19000 }
      : p.code === 'business'
        ? { ...p, monthlyPriceCents: 4900, annualPriceCents: 49000 }
        : p
  );

  const creerSubTest = (
    companyId: string,
    planCode: string,
    modality: 'gratuit' | 'essai' | 'achat',
    billingCycle: 'aucun' | 'mensuel' | 'annuel',
    nowIso: string
  ) => {
    const plan = plans.find((p) => p.code === planCode)!;
    const res = calculerDevisSouscription({ plan, modality, billingCycle, nowIso });
    assert.equal(res.ok, true);
    if (!res.ok) throw new Error('Devis invalide');
    return creerAbonnementInitial({
      companyId,
      plan,
      devis: res.devis,
      actorName: 'Test Owner',
      nowIso,
    }).subscription;
  };

  it('évalue correctement les alertes pour Gratuit limité (30 jours) et les forfaits payants actifs', () => {
    const subGratuit = creerSubTest(
      'c-free',
      'gratuit_limite',
      'gratuit',
      'aucun',
      '2026-06-01T00:00:00.000Z'
    );
    const alerteGratuit12h = obtenirAlertePreExpiration(subGratuit, '2026-06-30T12:00:00.000Z');
    assert.equal(alerteGratuit12h.isWarning, true);
    assert.equal(alerteGratuit12h.isUnder24Hours, true);
    assert.equal(alerteGratuit12h.dueDate, '2026-07-01T00:00:00.000Z');

    const alerteGratuitExpiree = obtenirAlertePreExpiration(subGratuit, '2026-07-01T00:00:01.000Z');
    assert.equal(alerteGratuitExpiree.isExpired, true);

    const subPayant = {
      ...creerSubTest('c-pro', 'pro', 'achat', 'mensuel', '2026-06-01T12:00:00.000Z'),
      status: 'actif' as const,
      currentPeriodEnd: '2026-07-01T12:00:00.000Z',
    };

    const alerte5j = obtenirAlertePreExpiration(subPayant, '2026-06-27T12:00:00.000Z');
    assert.equal(alerte5j.isWarning, true);
    assert.equal(alerte5j.isUnder24Hours, false);
    assert.equal(alerte5j.isExpired, false);
    assert.equal(alerte5j.daysRemaining, 4);

    const alerte12h = obtenirAlertePreExpiration(subPayant, '2026-07-01T00:00:00.000Z');
    assert.equal(alerte12h.isWarning, true);
    assert.equal(alerte12h.isUnder24Hours, true);
    assert.equal(alerte12h.isDueToday, true);
    assert.equal(alerte12h.isExpired, false);

    const alerteExpiree = obtenirAlertePreExpiration(subPayant, '2026-07-01T12:00:01.000Z');
    assert.equal(alerteExpiree.isWarning, true);
    assert.equal(alerteExpiree.isExpired, true);
    assert.equal(alerteExpiree.msRemaining, 0);
  });

  it('formate le compte à rebours HH:MM:SS de manière stable', () => {
    assert.equal(formaterCompteAReboursMs(0), '00:00:00');
    assert.equal(formaterCompteAReboursMs(-5000), '00:00:00');
    assert.equal(formaterCompteAReboursMs(3_661_000), '01:01:01');
    assert.equal(formaterCompteAReboursMs(86_399_000), '23:59:59');
  });

  it('déclenche le courriel Jour-J une seule fois par date d’échéance pour Gratuit limité et Pro PME', () => {
    const subGratuit = creerSubTest(
      'c-free',
      'gratuit_limite',
      'gratuit',
      'aucun',
      '2026-06-01T00:00:00.000Z'
    );
    assert.equal(doitEnvoyerEmailJourJ(subGratuit, '2026-06-30T23:59:59.000Z').shouldSend, false);
    const evalGratuitJourJ = doitEnvoyerEmailJourJ(subGratuit, '2026-07-01T08:00:00.000Z');
    assert.equal(evalGratuitJourJ.shouldSend, true);
    assert.equal(evalGratuitJourJ.dueDateKey, '2026-07-01');
    assert.equal(
      doitEnvoyerEmailJourJ(
        { ...subGratuit, expirationEmailSentForDate: '2026-07-01' },
        '2026-07-01T19:00:00.000Z'
      ).shouldSend,
      false
    );

    const subPayant = {
      ...creerSubTest('c-paid', 'pro', 'achat', 'annuel', '2026-06-01T00:00:00.000Z'),
      status: 'actif' as const,
      currentPeriodEnd: '2026-07-10T12:00:00.000Z',
      expirationEmailSentForDate: '2026-06-10',
    };
    const evalRenouvele = doitEnvoyerEmailJourJ(subPayant, '2026-07-10T09:00:00.000Z');
    assert.equal(evalRenouvele.shouldSend, true);
    assert.equal(evalRenouvele.dueDateKey, '2026-07-10');
  });
});

describe('Tri chronologique décroissant des produits', () => {
  it('place les produits les plus récents en premier et préserve l’ordre des anciens produits sans date', () => {
    const produits = [
      { id: 'legacy-1' },
      { id: 'old', createdAt: '2026-01-10T08:00:00.000Z' },
      { id: 'legacy-2' },
      { id: 'newest', createdAt: '2026-12-18T10:00:00.000Z' },
      { id: 'same-1', createdAt: '2026-06-01T12:00:00.000Z' },
      { id: 'same-2', createdAt: '2026-06-01T12:00:00.000Z' },
    ];
    const tries = trierProduitsChronoDecroissant(produits);
    assert.deepEqual(
      tries.map((p) => p.id),
      ['newest', 'same-1', 'same-2', 'old', 'legacy-1', 'legacy-2']
    );
  });
});
