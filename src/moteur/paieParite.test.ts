// ============================================================================
// TEST DE NON-DÉRIVE FRONTEND / BACKEND — RÈGLES INDICATIVES DE PAIE
// Compare les calculs de `calculerMontantsBulletinPaie` (TypeScript) avec
// `backend_django/apps/paie_projets/services_paie.py` (Python) sur les 7 packs.
// Exécution : npx tsx src/moteur/paieParite.test.ts
// ============================================================================

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { obtenirPackPays } from '../configuration/packsPays';
import type { CodeDevise } from '../types/comptabilite';
import { calculerMontantsBulletinPaie } from './moteurComptable';

interface CasParitePaie {
  pack: string;
  currency: CodeDevise;
  baseSalaryCents: number;
  overtimeCents: number;
  bonusCents: number;
  allowanceCents: number;
  otherDeductionsCents: number;
}

const casTests: CasParitePaie[] = [
  { pack: 'HT_PCGH', currency: 'HTG', baseSalaryCents: 3_000_000, overtimeCents: 200_000, bonusCents: 100_000, allowanceCents: 500_000, otherDeductionsCents: 50_000 },
  { pack: 'HT_PCGH', currency: 'HTG', baseSalaryCents: 450_000, overtimeCents: 0, bonusCents: 0, allowanceCents: 0, otherDeductionsCents: 0 },
  { pack: 'FR_PCG', currency: 'EUR', baseSalaryCents: 350_000, overtimeCents: 25_000, bonusCents: 10_000, allowanceCents: 5_000, otherDeductionsCents: 2_000 },
  { pack: 'OHADA_SYSCOHADA', currency: 'XOF', baseSalaryCents: 450_000, overtimeCents: 25_000, bonusCents: 50_000, allowanceCents: 30_000, otherDeductionsCents: 0 },
  { pack: 'US_GAAP', currency: 'USD', baseSalaryCents: 650_000, overtimeCents: 0, bonusCents: 50_000, allowanceCents: 20_000, otherDeductionsCents: 15_000 },
  { pack: 'CA_ASPE', currency: 'CAD', baseSalaryCents: 550_000, overtimeCents: 15_000, bonusCents: 25_000, allowanceCents: 10_000, otherDeductionsCents: 5_000 },
  { pack: 'DO_NIIF', currency: 'DOP', baseSalaryCents: 5_500_000, overtimeCents: 250_000, bonusCents: 0, allowanceCents: 300_000, otherDeductionsCents: 0 },
  { pack: 'INTL_IFRS', currency: 'USD', baseSalaryCents: 400_000, overtimeCents: 10_000, bonusCents: 20_000, allowanceCents: 0, otherDeductionsCents: 0 },
];

const scriptPython = `
import json, sys
from pathlib import Path
sys.path.insert(0, str(Path("backend_django").resolve()))
from apps.paie_projets.services_paie import AVERTISSEMENT_REGLES_PAIE, calculer_montants_bulletin_paie

cas_liste = json.loads(sys.argv[1])
resultats = []
for c in cas_liste:
    r = calculer_montants_bulletin_paie(
        base_salary_cents=c["baseSalaryCents"],
        overtime_cents=c["overtimeCents"],
        bonus_cents=c["bonusCents"],
        allowance_cents=c["allowanceCents"],
        other_deductions_cents=c["otherDeductionsCents"],
        country_pack_code=c["pack"],
        base_currency=c["currency"],
    )
    resultats.append(r)
print(json.dumps({"disclaimer": AVERTISSEMENT_REGLES_PAIE, "results": resultats}))
`;

const sortiePy = execFileSync('python3', ['-c', scriptPython, JSON.stringify(casTests)], {
  encoding: 'utf-8',
});
const payloadPy = JSON.parse(sortiePy) as {
  disclaimer: string;
  results: Array<{
    gross_salary_cents: number;
    ona_employee_cents: number;
    iri_tax_cents: number;
    net_payable_cents: number;
    ona_employer_cents: number;
    ofatma_employer_cents: number;
    total_employer_cost_cents: number;
  }>;
};

assert.ok(
  payloadPy.disclaimer.toLowerCase().includes('indicatif') &&
    payloadPy.disclaimer.toLowerCase().includes('avis fiscal'),
  'Avertissement indicatif backend manquant'
);

for (let i = 0; i < casTests.length; i += 1) {
  const cas = casTests[i];
  const py = payloadPy.results[i];
  const pack = obtenirPackPays(cas.pack);
  assert.ok(
    Boolean(pack.payrollRules.taxAuthorityNote?.trim()) &&
      /(indicat|template|comptable|accountant|cpa|contador)/i.test(pack.payrollRules.taxAuthorityNote),
    `Note indicative/comptable frontend manquante sur ${cas.pack}`
  );

  const ts = calculerMontantsBulletinPaie({
    payRunId: 'pr_parity',
    employeeId: 'emp_parity',
    employeeName: 'Test Parité',
    periodLabel: '2026-11',
    baseSalaryCents: cas.baseSalaryCents,
    overtimeCents: cas.overtimeCents,
    bonusCents: cas.bonusCents,
    allowanceCents: cas.allowanceCents,
    otherDeductionsCents: cas.otherDeductionsCents,
    countryPackCode: cas.pack,
    baseCurrency: cas.currency,
  });

  assert.equal(ts.grossSalaryCents, py.gross_salary_cents, `Écart grossSalaryCents sur ${cas.pack}`);
  assert.equal(ts.onaEmployeeCents, py.ona_employee_cents, `Écart onaEmployeeCents sur ${cas.pack}`);
  assert.equal(ts.iriTaxCents, py.iri_tax_cents, `Écart iriTaxCents sur ${cas.pack}`);
  assert.equal(ts.netPayableCents, py.net_payable_cents, `Écart netPayableCents sur ${cas.pack}`);
  assert.equal(ts.onaEmployerCents, py.ona_employer_cents, `Écart onaEmployerCents sur ${cas.pack}`);
  assert.equal(ts.ofatmaEmployerCents, py.ofatma_employer_cents, `Écart ofatmaEmployerCents sur ${cas.pack}`);
  assert.equal(ts.totalEmployerCostCents, py.total_employer_cost_cents, `Écart totalEmployerCostCents sur ${cas.pack}`);
}

console.log(`Parité paie frontend/backend vérifiée sur ${casTests.length} cas multi-pays.`);
