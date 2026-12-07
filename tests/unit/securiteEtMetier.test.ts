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
  estAbonnementVerrouille,
  verifierAccesFonctionnalite,
} from '../../src/services/serviceAbonnement';
import {
  analyserEtValiderLignesImportMassePaie,
  estDateIsoCalendaireValide,
} from '../../src/utilitaires/importMassePaie';
import type { DossierEntreprise } from '../../src/types/comptabilite';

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
