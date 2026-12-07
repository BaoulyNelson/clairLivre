// ============================================================================
// IMPORT MASSIF — EMPLOYÉS, PRESTATAIRES & NOTES DE FRAIS (PARSEUR & VALIDATEUR)
// ============================================================================

import type {
  CodeDevise,
  CompteComptable,
  Employe,
  Fournisseur,
  Projet,
  TauxTaxe,
} from '../types/comptabilite';
import { pourcentageDeCentimes, versCentimes } from './monnaie';

export type TypeImportMassePaie = 'employes' | 'prestataires' | 'notes_frais';

export interface DonneesEmployeImport {
  code: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  roleTitle: string;
  department: string;
  hireDate: string;
  contractType: string;
  baseSalary: string;
  transportAllowance: string;
  paymentMethod: string;
  nif: string;
  cin: string;
}

export interface DonneesPrestataireImport {
  code: string;
  name: string;
  email: string;
  phone: string;
  address: string;
  city: string;
  nif: string;
  paymentTermsDays: string;
  subjectToWithholding: string;
  currency: string;
}

export interface DonneesNoteFraisImport {
  employeeRef: string;
  date: string;
  description: string;
  accountCode: string;
  taxRateRef: string;
  amountHt: string;
  projectCode: string;
}

export type DonneesLigneImportMassePaie =
  | DonneesEmployeImport
  | DonneesPrestataireImport
  | DonneesNoteFraisImport;

export interface LigneImportMasseValidee<T = DonneesLigneImportMassePaie> {
  rowIndex: number;
  data: T;
  errors: Record<string, string>;
  isValid: boolean;
  resolvedMeta?: {
    employeeId?: string;
    employeeName?: string;
    accountId?: string;
    taxRateId?: string;
    taxRatePercent?: number;
    projectId?: string;
    subtotalCents?: number;
    taxCents?: number;
    totalCents?: number;
  };
}

export interface ContexteValidationImportMasse {
  primaryCurrency: CodeDevise;
  todayIso: string;
  employees: Pick<Employe, 'id' | 'code' | 'firstName' | 'lastName' | 'email' | 'isActive'>[];
  vendors: Pick<Fournisseur, 'id' | 'code' | 'name' | 'email' | 'nif' | 'isContractor'>[];
  accounts: Pick<CompteComptable, 'id' | 'code' | 'name' | 'nature' | 'isActive'>[];
  taxRates: Pick<TauxTaxe, 'id' | 'name' | 'ratePercent' | 'isWithholding' | 'isActive'>[];
  projects: Pick<Projet, 'id' | 'code' | 'name'>[];
}

const REGEX_EMAIL_VALIDE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function normaliserCleEntete(cle: string): string {
  return String(cle || '')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function construireLookupLigne(ligne: Record<string, unknown>): Map<string, string> {
  const map = new Map<string, string>();
  for (const [k, v] of Object.entries(ligne || {})) {
    const norm = normaliserCleEntete(k);
    if (!norm) continue;
    map.set(norm, String(v ?? '').trim());
  }
  return map;
}

function lireChampFlexible(lookup: Map<string, string>, alias: string[]): string {
  for (const a of alias) {
    const val = lookup.get(a);
    if (val !== undefined && val !== '') return val;
  }
  return '';
}

export function estDateIsoCalendaireValide(valeur: string): boolean {
  const net = String(valeur || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(net)) return false;
  const [a, m, j] = net.split('-').map(Number);
  const d = new Date(Date.UTC(a, m - 1, j));
  return d.getUTCFullYear() === a && d.getUTCMonth() === m - 1 && d.getUTCDate() === j;
}

function normaliserNombreDecimal(valeur: string): number {
  const net = String(valeur || '')
    .trim()
    .replace(/\s+/g, '')
    .replace(',', '.');
  if (!net) return NaN;
  const n = Number(net);
  return Number.isFinite(n) ? n : NaN;
}

function normaliserBooleenTexte(valeur: string, defaut = false): boolean | null {
  const net = normaliserCleEntete(valeur);
  if (!net) return defaut;
  if (['1', 'oui', 'yes', 'true', 'vrai', 'y', 'o'].includes(net)) return true;
  if (['0', 'non', 'no', 'false', 'faux', 'n'].includes(net)) return false;
  return null;
}

function normaliserContrat(valeur: string): 'CDI' | 'CDD' | 'Consultant' | null {
  const net = normaliserCleEntete(valeur);
  if (!net || net === 'cdi' || net === 'permanent') return 'CDI';
  if (net === 'cdd' || net === 'fixed_term' || net === 'temporaire') return 'CDD';
  if (net === 'consultant' || net === 'freelance' || net === 'prestataire') return 'Consultant';
  return null;
}

function normaliserModePaiementEmploye(valeur: string): 'virement' | 'especes' | 'cheque' | null {
  const net = normaliserCleEntete(valeur);
  if (!net || net === 'virement' || net === 'transfer' || net === 'bank' || net === 'virman') return 'virement';
  if (net === 'especes' || net === 'espece' || net === 'cash' || net === 'caisse') return 'especes';
  if (net === 'cheque' || net === 'check' || net === 'chq') return 'cheque';
  return null;
}

export function mapperLigneBruteVersDonnees(
  type: TypeImportMassePaie,
  raw: Record<string, unknown>,
  ctx: Pick<ContexteValidationImportMasse, 'primaryCurrency' | 'todayIso'>
): DonneesLigneImportMassePaie {
  const l = construireLookupLigne(raw);

  if (type === 'employes') {
    return {
      code: lireChampFlexible(l, ['code', 'matricule', 'employee_code', 'staff_id', 'id_employe']),
      firstName: lireChampFlexible(l, ['prenom', 'first_name', 'firstname', 'given_name']),
      lastName: lireChampFlexible(l, ['nom', 'last_name', 'lastname', 'surname', 'siyati']),
      email: lireChampFlexible(l, ['email', 'courriel', 'e_mail', 'mail']).toLowerCase(),
      phone: lireChampFlexible(l, ['telephone', 'phone', 'tel', 'mobile']),
      roleTitle: lireChampFlexible(l, ['poste', 'role_title', 'job_title', 'fonction', 'titre']) || 'Collaborateur',
      department: lireChampFlexible(l, ['departement', 'department', 'service']) || 'Opérations',
      hireDate: lireChampFlexible(l, ['date_embauche', 'hire_date', 'date_entree', 'embauche']) || ctx.todayIso,
      contractType: lireChampFlexible(l, ['contrat', 'contract_type', 'type_contrat']) || 'CDI',
      baseSalary: lireChampFlexible(l, ['salaire_base', 'base_salary', 'salaire', 'salary']),
      transportAllowance:
        lireChampFlexible(l, ['indemnite_transport', 'transport_allowance', 'indemnite', 'allowance']) || '0',
      paymentMethod: lireChampFlexible(l, ['mode_paiement', 'payment_method', 'paiement']) || 'virement',
      nif: lireChampFlexible(l, ['nif', 'tax_id']),
      cin: lireChampFlexible(l, ['cin', 'id_national', 'carte_identite']),
    } satisfies DonneesEmployeImport;
  }

  if (type === 'prestataires') {
    return {
      code: lireChampFlexible(l, ['code', 'matricule', 'vendor_code', 'ref']),
      name: lireChampFlexible(l, ['nom', 'name', 'prestataire', 'contractor', 'raison_sociale', 'fournisseur']),
      email: lireChampFlexible(l, ['email', 'courriel', 'e_mail', 'mail']).toLowerCase(),
      phone: lireChampFlexible(l, ['telephone', 'phone', 'tel', 'mobile']),
      address: lireChampFlexible(l, ['adresse', 'address']),
      city: lireChampFlexible(l, ['ville', 'city']),
      nif: lireChampFlexible(l, ['nif', 'tax_id', 'id_fiscal', 'siret', 'ein', 'rnc']),
      paymentTermsDays:
        lireChampFlexible(l, ['delai_paiement', 'payment_terms_days', 'delai', 'echeance_jours', 'terms']) || '30',
      subjectToWithholding:
        lireChampFlexible(l, ['retenue_source', 'subject_to_withholding', 'retenue', 'withholding']) || 'oui',
      currency: (lireChampFlexible(l, ['devise', 'currency']) || ctx.primaryCurrency).toUpperCase(),
    } satisfies DonneesPrestataireImport;
  }

  return {
    employeeRef: lireChampFlexible(l, [
      'employe',
      'employee',
      'employee_ref',
      'matricule',
      'nom_employe',
      'collaborateur',
    ]),
    date: lireChampFlexible(l, ['date', 'expense_date']) || ctx.todayIso,
    description: lireChampFlexible(l, ['description', 'motif', 'libelle', 'memo', 'note']),
    accountCode: lireChampFlexible(l, ['compte_charge', 'compte', 'account_code', 'account']),
    taxRateRef: lireChampFlexible(l, ['taxe', 'taux_taxe', 'tax', 'tax_rate', 'tax_rate_ref']) || '0',
    amountHt: lireChampFlexible(l, ['montant_ht', 'amount_ht', 'montant', 'amount', 'subtotal']),
    projectCode: lireChampFlexible(l, ['projet', 'project_code', 'project']),
  } satisfies DonneesNoteFraisImport;
}

export function revaliderLignesImportMassePaie(
  type: TypeImportMassePaie,
  donneesLignes: DonneesLigneImportMassePaie[],
  ctx: ContexteValidationImportMasse
): LigneImportMasseValidee[] {
  if (type === 'employes') {
    const codesVus = new Set(ctx.employees.map((e) => e.code.trim().toUpperCase()).filter(Boolean));
    const emailsVus = new Set(ctx.employees.map((e) => e.email.trim().toLowerCase()).filter(Boolean));
    const nomsVus = new Set(
      ctx.employees.map((e) => `${e.firstName.trim().toLowerCase()}|${e.lastName.trim().toLowerCase()}`)
    );

    return donneesLignes.map((raw, idx) => {
      const d = raw as DonneesEmployeImport;
      const errors: Record<string, string> = {};

      if (!d.firstName.trim()) errors.firstName = 'Prénom requis';
      if (!d.lastName.trim()) errors.lastName = 'Nom requis';

      const emailNet = d.email.trim().toLowerCase();
      if (emailNet) {
        if (!REGEX_EMAIL_VALIDE.test(emailNet)) {
          errors.email = 'Courriel invalide';
        } else if (emailsVus.has(emailNet)) {
          errors.email = 'Courriel déjà existant ou en double';
        }
      }

      const codeNet = d.code.trim().toUpperCase();
      if (codeNet && codesVus.has(codeNet)) {
        errors.code = 'Matricule déjà existant ou en double';
      }

      const nomCle = `${d.firstName.trim().toLowerCase()}|${d.lastName.trim().toLowerCase()}`;
      if (d.firstName.trim() && d.lastName.trim() && !emailNet && nomsVus.has(nomCle)) {
        errors.lastName = 'Employé homonyme déjà présent';
      }

      if (!estDateIsoCalendaireValide(d.hireDate)) {
        errors.hireDate = 'Date invalide (AAAA-MM-JJ)';
      }

      const contratNorm = normaliserContrat(d.contractType);
      if (!contratNorm) {
        errors.contractType = 'Contrat invalide (CDI, CDD, Consultant)';
      }

      const modeNorm = normaliserModePaiementEmploye(d.paymentMethod);
      if (!modeNorm) {
        errors.paymentMethod = 'Mode invalide (virement, especes, cheque)';
      }

      const salaire = normaliserNombreDecimal(d.baseSalary);
      if (!Number.isFinite(salaire) || salaire <= 0) {
        errors.baseSalary = 'Salaire > 0 requis';
      }

      const indemnite = d.transportAllowance.trim() === '' ? 0 : normaliserNombreDecimal(d.transportAllowance);
      if (!Number.isFinite(indemnite) || indemnite < 0) {
        errors.transportAllowance = 'Indemnité >= 0 requise';
      }

      const isValid = Object.keys(errors).length === 0;
      if (isValid) {
        if (codeNet) codesVus.add(codeNet);
        if (emailNet) emailsVus.add(emailNet);
        nomsVus.add(nomCle);
      }

      return {
        rowIndex: idx + 1,
        data: {
          ...d,
          code: codeNet,
          email: emailNet,
          contractType: contratNorm || d.contractType,
          paymentMethod: modeNorm || d.paymentMethod,
        },
        errors,
        isValid,
      };
    });
  }

  if (type === 'prestataires') {
    const codesVus = new Set(ctx.vendors.map((v) => v.code.trim().toUpperCase()).filter(Boolean));
    const emailsVus = new Set(ctx.vendors.map((v) => v.email.trim().toLowerCase()).filter(Boolean));
    const nomsVus = new Set(ctx.vendors.map((v) => v.name.trim().toLowerCase()).filter(Boolean));

    return donneesLignes.map((raw, idx) => {
      const d = raw as DonneesPrestataireImport;
      const errors: Record<string, string> = {};

      const nomNet = d.name.trim();
      if (!nomNet) {
        errors.name = 'Nom du prestataire requis';
      } else if (nomsVus.has(nomNet.toLowerCase())) {
        errors.name = 'Prestataire déjà existant ou en double';
      }

      const codeNet = d.code.trim().toUpperCase();
      if (codeNet && codesVus.has(codeNet)) {
        errors.code = 'Code déjà existant ou en double';
      }

      const emailNet = d.email.trim().toLowerCase();
      if (emailNet) {
        if (!REGEX_EMAIL_VALIDE.test(emailNet)) {
          errors.email = 'Courriel invalide';
        } else if (emailsVus.has(emailNet)) {
          errors.email = 'Courriel déjà utilisé';
        }
      }

      const delai = d.paymentTermsDays.trim() === '' ? 30 : Number(d.paymentTermsDays.trim());
      if (!Number.isInteger(delai) || delai < 0 || delai > 365) {
        errors.paymentTermsDays = 'Délai entier (0–365)';
      }

      const retenue = normaliserBooleenTexte(d.subjectToWithholding, true);
      if (retenue === null) {
        errors.subjectToWithholding = 'Valeur oui / non requise';
      }

      const deviseNet = (d.currency || ctx.primaryCurrency).trim().toUpperCase();
      if (!/^[A-Z]{3}$/.test(deviseNet)) {
        errors.currency = 'Code devise ISO (3 lettres)';
      }

      const isValid = Object.keys(errors).length === 0;
      if (isValid) {
        if (codeNet) codesVus.add(codeNet);
        if (emailNet) emailsVus.add(emailNet);
        nomsVus.add(nomNet.toLowerCase());
      }

      return {
        rowIndex: idx + 1,
        data: {
          ...d,
          code: codeNet,
          email: emailNet,
          currency: deviseNet,
          subjectToWithholding: retenue === null ? d.subjectToWithholding : retenue ? 'oui' : 'non',
        },
        errors,
        isValid,
      };
    });
  }

  // notes_frais
  const comptesCharges = ctx.accounts.filter((a) => a.nature === 'charges');
  const compteDefaut =
    comptesCharges.find((a) => a.code === '6150') || comptesCharges[0] || ctx.accounts[0];
  const taxesNonRetenue = ctx.taxRates.filter((t) => !t.isWithholding);

  return donneesLignes.map((raw, idx) => {
    const d = raw as DonneesNoteFraisImport;
    const errors: Record<string, string> = {};

    const empRef = d.employeeRef.trim().toLowerCase();
    const empTrouve = empRef
      ? ctx.employees.find(
          (e) =>
            e.id.toLowerCase() === empRef ||
            e.code.trim().toLowerCase() === empRef ||
            e.email.trim().toLowerCase() === empRef ||
            `${e.firstName} ${e.lastName}`.trim().toLowerCase() === empRef
        )
      : undefined;
    if (!empTrouve) {
      errors.employeeRef = 'Employé introuvable (matricule, courriel ou nom complet)';
    }

    if (!estDateIsoCalendaireValide(d.date)) {
      errors.date = 'Date invalide (AAAA-MM-JJ)';
    }

    if (d.description.trim().length < 2) {
      errors.description = 'Description requise';
    }

    const codeCompteNet = d.accountCode.trim();
    const compteTrouve = codeCompteNet
      ? comptesCharges.find(
          (a) =>
            a.code.toLowerCase() === codeCompteNet.toLowerCase() ||
            a.id.toLowerCase() === codeCompteNet.toLowerCase()
        )
      : compteDefaut;
    if (!compteTrouve) {
      errors.accountCode = 'Compte de charge inconnu';
    }

    const taxeBrute = d.taxRateRef.trim().replace('%', '').trim();
    let taxeTrouvee: (typeof taxesNonRetenue)[number] | undefined;
    if (!taxeBrute || taxeBrute === '0' || taxeBrute.toLowerCase() === 'aucune' || taxeBrute.toLowerCase() === 'none') {
      taxeTrouvee =
        taxesNonRetenue.find((t) => t.ratePercent === 0) ||
        taxesNonRetenue[0];
    } else {
      const pct = normaliserNombreDecimal(taxeBrute);
      taxeTrouvee = taxesNonRetenue.find(
        (t) =>
          t.id.toLowerCase() === taxeBrute.toLowerCase() ||
          t.name.toLowerCase() === d.taxRateRef.trim().toLowerCase() ||
          (Number.isFinite(pct) && Math.abs(t.ratePercent - pct) < 0.001)
      );
      if (!taxeTrouvee) {
        errors.taxRateRef = 'Taux de taxe introuvable';
      }
    }

    let projetTrouve: (typeof ctx.projects)[number] | undefined;
    const projNet = d.projectCode.trim();
    if (projNet) {
      projetTrouve = ctx.projects.find(
        (p) =>
          p.id.toLowerCase() === projNet.toLowerCase() ||
          p.code.toLowerCase() === projNet.toLowerCase() ||
          p.name.toLowerCase() === projNet.toLowerCase()
      );
      if (!projetTrouve) {
        errors.projectCode = 'Projet introuvable';
      }
    }

    const montant = normaliserNombreDecimal(d.amountHt);
    if (!Number.isFinite(montant) || montant <= 0) {
      errors.amountHt = 'Montant HT > 0 requis';
    }

    const subtotalCents = Number.isFinite(montant) && montant > 0 ? versCentimes(montant, ctx.primaryCurrency) : 0;
    const ratePercent = !taxeBrute || taxeBrute === '0' || taxeBrute.toLowerCase() === 'aucune'
      ? 0
      : taxeTrouvee?.ratePercent || 0;
    const taxCents = pourcentageDeCentimes(subtotalCents, ratePercent);
    const totalCents = subtotalCents + taxCents;

    return {
      rowIndex: idx + 1,
      data: d,
      errors,
      isValid: Object.keys(errors).length === 0,
      resolvedMeta: {
        employeeId: empTrouve?.id,
        employeeName: empTrouve ? `${empTrouve.firstName} ${empTrouve.lastName}` : undefined,
        accountId: compteTrouve?.id,
        taxRateId: taxeTrouvee?.id || '',
        taxRatePercent: ratePercent,
        projectId: projetTrouve?.id,
        subtotalCents,
        taxCents,
        totalCents,
      },
    };
  });
}

export function analyserEtValiderLignesImportMassePaie(
  type: TypeImportMassePaie,
  rawRows: Record<string, unknown>[],
  ctx: ContexteValidationImportMasse
): LigneImportMasseValidee[] {
  const donnees = (rawRows || []).map((r) => mapperLigneBruteVersDonnees(type, r, ctx));
  return revaliderLignesImportMassePaie(type, donnees, ctx);
}

export function genererLignesModeleImportMassePaie(
  type: TypeImportMassePaie,
  currency: CodeDevise,
  options?: { sampleEmployeeRef?: string; sampleAccountCode?: string; todayIso?: string }
): Record<string, unknown>[] {
  const dateRef = options?.todayIso || new Date().toISOString().slice(0, 10);
  if (type === 'employes') {
    return [
      {
        code: 'EMP-101',
        first_name: 'Claire',
        last_name: 'Jean-Baptiste',
        email: 'claire.jb@entreprise.com',
        phone: '+509 3700 1122',
        role_title: 'Comptable junior',
        department: 'Finance',
        hire_date: dateRef,
        contract_type: 'CDI',
        base_salary: '1250',
        transport_allowance: '100',
        payment_method: 'virement',
        nif: '004-210-339-1',
        cin: '',
      },
    ];
  }
  if (type === 'prestataires') {
    return [
      {
        code: 'PRES-101',
        name: 'Cabinet Horizon Conseil',
        email: 'facturation@horizon-conseil.com',
        phone: '+509 3811 2233',
        address: '14 Rue des Miracles',
        city: 'Port-au-Prince',
        nif: '008-114-552-9',
        payment_terms_days: '30',
        subject_to_withholding: 'oui',
        currency,
      },
    ];
  }
  return [
    {
      employee_ref: options?.sampleEmployeeRef || 'EMP-01',
      date: dateRef,
      description: 'Déplacement mission client',
      account_code: options?.sampleAccountCode || '6150',
      tax_rate: '0',
      amount_ht: '185.00',
      project_code: '',
    },
  ];
}
