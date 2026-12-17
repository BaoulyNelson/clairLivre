// ============================================================================
// MODULE 3.13 — UTILISATEURS, RÔLES, PISTE D'AUDIT & SAUVEGARDES
// ============================================================================

import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  FileUp,
  KeyRound,
  Link2,
  Lock,
  MailPlus,
  RefreshCw,
  Send,
  Settings,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Upload,
  UserCheck,
  UserPlus,
  XCircle,
} from 'lucide-react';
import { ChampMotDePasse } from '../composants/interface/ChampMotDePasse';
import {
  AvatarUtilisateur,
  BadgeStatut,
  BoutonPrincipal,
  BoutonSecondaire,
  Carte,
  EntetePage,
  Modale,
  OngletsSegmentes,
  TableauDonnees,
} from '../composants/interface/ComposantsCommuns';
import { IndicateurRobustesseMotDePasse } from '../composants/interface/IndicateurRobustesseMotDePasse';
import { utiliserMagasinApplication } from '../etat/magasinApplication';
import {
  identifiantSuivantMoteur,
  verifierReconciliationCroisee,
} from '../moteur/moteurComptable';
import {
  obtenirInfoQuotaStockage,
  sauvegardeHebdomadaireRequise,
  serviceDonnees,
  VERSION_SCHEMA_ACTUELLE,
} from '../services/serviceDonnees';
import { clientApi, type RapportIntegriteAudit } from '../services/clientApi';
import { utiliserTraduction } from '../traductions';
import type {
  CompteUtilisateur,
  InvitationUtilisateur,
  JournalAudit,
  TypeRole,
} from '../types/comptabilite';
import {
  analyserTableurImporte,
  exporterVersCsv,
  exporterVersExcel,
  telechargerBlob,
} from '../utilitaires/exportations';
import {
  construireLienActivationInvitation,
  extraireDestinatairesDepuisTableur,
  MODULES_PERMISSIONS_CUSTOM,
  parserDestinatairesInvitations,
  statutEffectifInvitation,
  validerDestinatairesInvitations,
} from '../utilitaires/invitationsMasse';
import { dateDuJourDansFuseau, formaterDateFr, formaterMontant } from '../utilitaires/monnaie';
import {
  evaluerRobustesseMotDePasse,
  genererMotDePasseSecurise,
} from '../utilitaires/validationMotDePasse';

const LISTE_ROLES: TypeRole[] = [
  'Propriétaire',
  'Administrateur',
  'Comptable',
  'Gestionnaire de ventes',
  "Gestionnaire d'achats",
  'Caissier',
  'Employé',
  'Lecture seule',
  'Comptable externe',
];

export function PageUtilisateurs() {
  const {
    workspace,
    initialiserDepuisApi,
    obtenirEntrepriseActive,
    currentUserId,
    currentUserRole,
    isSuperuser,
    definirRoleUtilisateurActuel,
    changerUtilisateurConnecte,
    definirRoute,
    enregistrerCompteUtilisateur,
    creerMembreDirectServeur,
    reinitialiserMotDePasseMembre,
    creerInvitationUtilisateur,
    creerInvitationsLot,
    renvoyerInvitationUtilisateur,
    revoquerInvitationUtilisateur,
    activeSubTab,
    enregistrerClient,
    restaurerSauvegardeEspace,
    marquerSauvegardeTelechargee,
    afficherNotification,
  } = utiliserMagasinApplication();
  const { dict, t } = utiliserTraduction();
  const up = dict.utilisateursPage;
  const roles = dict.rolesComplets as Record<string, string>;
  const company = obtenirEntrepriseActive();
  const baseCurrency = company.settings.primaryCurrency || 'USD';
  const todayIso = dateDuJourDansFuseau(company.settings.timezone);
  const defaultTaxId =
    company.taxRates.find((t) => !t.isWithholding)?.id || company.taxRates[0]?.id || '';

  useEffect(() => {
    void initialiserDepuisApi();
  }, [initialiserDepuisApi]);

  const [tab, setTab] = useState('audit');
  const [auditLogsServeur, setAuditLogsServeur] = useState<JournalAudit[] | null>(null);
  const [rapportAuditServeur, setRapportAuditServeur] = useState<RapportIntegriteAudit | null>(null);
  const [erreurAuditServeur, setErreurAuditServeur] = useState<string | null>(null);
  useEffect(() => {
    if (
      activeSubTab &&
      ['audit', 'integrite', 'utilisateurs', 'invitations', 'matrice', 'sauvegarde'].includes(activeSubTab)
    ) {
      setTab(activeSubTab);
    }
  }, [activeSubTab]);

  useEffect(() => {
    let actif = true;
    setAuditLogsServeur(null);
    setRapportAuditServeur(null);
    setErreurAuditServeur(null);
    const companyId = company.settings.id;
    if (!companyId) return () => { actif = false; };

    void Promise.all([
      clientApi.chargerJournalAudit(companyId),
      clientApi.verifierJournalAudit(companyId),
    ]).then(([journal, integrite]) => {
      if (!actif) return;
      if (journal.ok && journal.logs) setAuditLogsServeur(journal.logs);
      if (integrite.ok && integrite.report) setRapportAuditServeur(integrite.report);
      const erreur = journal.error || integrite.error;
      if (erreur) {
        setErreurAuditServeur(erreur);
        afficherNotification({
          title: up.tabAudit,
          description: erreur,
          variant: 'erreur',
        });
      }
    });
    return () => { actif = false; };
  }, [company.settings.id, afficherNotification, up.tabAudit]);

  // État onglet Invitations massives
  const [invMasseTexte, setInvMasseTexte] = useState('');
  const [invMasseRole, setInvMasseRole] = useState<TypeRole>('Employé');
  const [invMassePerms, setInvMassePerms] = useState<string[]>([]);
  const [invMasseEnCours, setInvMasseEnCours] = useState(false);
  const [invMasseResultat, setInvMasseResultat] = useState<{
    created: InvitationUtilisateur[];
    rejected: { email: string; reason: string }[];
  } | null>(null);
  const [invFiltreStatut, setInvFiltreStatut] = useState<
    'toutes' | 'en_attente' | 'acceptée' | 'expirée' | 'révoquée'
  >('toutes');
  const [invRenvoiIdEnCours, setInvRenvoiIdEnCours] = useState<string | null>(null);
  const [lienCopieId, setLienCopieId] = useState<string | null>(null);
  const [modeAjout, setModeAjout] = useState<'inviter' | 'direct'>('inviter');
  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newUsername, setNewUsername] = useState('');
  const [newRole, setNewRole] = useState<TypeRole>('Comptable');
  const [newTempPassword, setNewTempPassword] = useState('');
  const [newMustChangePassword, setNewMustChangePassword] = useState(true);
  const [creationDirecteEnCours, setCreationDirecteEnCours] = useState(false);
  const [erreurCreationDirecte, setErreurCreationDirecte] = useState<string | null>(null);
  const [dernierMdpTempCree, setDernierMdpTempCree] = useState<{
    name: string;
    email: string;
    password: string;
  } | null>(null);
  const [dernierCodeInvite, setDernierCodeInvite] = useState<string | null>(null);
  const [codeCopieId, setCodeCopieId] = useState<string | null>(null);
  const [tamperReport, setTamperReport] = useState<ReturnType<typeof verifierReconciliationCroisee> | null>(null);

  // Modale gestion mot de passe membre
  const [membreModaleMdp, setMembreModaleMdp] = useState<CompteUtilisateur | null>(null);
  const [modeReinitMembre, setModeReinitMembre] = useState<'temp_password' | 'send_reset'>('temp_password');
  const [mdpTempMembre, setMdpTempMembre] = useState('');
  const [exigerChangementMembre, setExigerChangementMembre] = useState(true);
  const [revoquerSessionsMembre, setRevoquerSessionsMembre] = useState(true);
  const [canalReinitMembre, setCanalReinitMembre] = useState<'auto' | 'email' | 'sms'>('auto');
  const [reinitEnCours, setReinitEnCours] = useState(false);
  const [erreurReinitMembre, setErreurReinitMembre] = useState<string | null>(null);
  const [confirmationMdpTempMembre, setConfirmationMdpTempMembre] = useState<{
    name: string;
    email: string;
    password: string;
  } | null>(null);

  const peutGererMdpEquipe =
    isSuperuser || currentUserRole === 'Propriétaire' || currentUserRole === 'Administrateur';

  const estCibleMdpAutorisee = (u: CompteUtilisateur) =>
    peutGererMdpEquipe &&
    (!u.isSuperuser || isSuperuser) &&
    (u.role !== 'Propriétaire' || currentUserRole === 'Propriétaire' || isSuperuser);

  const fermerModaleMdpMembre = () => {
    setMembreModaleMdp(null);
    setMdpTempMembre('');
    setErreurReinitMembre(null);
    setConfirmationMdpTempMembre(null);
  };

  const auditLogsAffiches = auditLogsServeur ?? company.auditLogs;
  const integrityReportLocal = verifierReconciliationCroisee(company);
  const integrityReport = {
    ...integrityReportLocal,
    auditChain: rapportAuditServeur ?? integrityReportLocal.auditChain,
    allPassed:
      integrityReportLocal.checks.every((check) => check.passed) &&
      integrityReportLocal.journalChain.valid &&
      integrityReportLocal.journalChain.contentHashesUnverifiable === 0 &&
      (rapportAuditServeur?.valid ?? integrityReportLocal.auditChain.valid),
  };
  const integrityOnlyPartial =
    integrityReportLocal.checks.every((check) => check.passed) &&
    integrityReportLocal.journalChain.valid &&
    integrityReportLocal.journalChain.contentHashesUnverifiable > 0 &&
    (rapportAuditServeur?.valid ?? integrityReportLocal.auditChain.valid);
  const quotaInfo = obtenirInfoQuotaStockage(workspace);
  const weeklyBackupNeeded = sauvegardeHebdomadaireRequise(workspace);

  const handleSimulateTamper = () => {
    const clone = JSON.parse(JSON.stringify(company)) as typeof company;
    if (clone.journalEntries[0]?.lines[0]) {
      clone.journalEntries[0].lines[0].debitCents += 100;
    }
    if (clone.auditLogs[0]) {
      clone.auditLogs[0].afterSummary = `${clone.auditLogs[0].afterSummary || ''} [ALTÉRÉ]`;
    }
    setTamperReport(verifierReconciliationCroisee(clone));
  };

  const handleBackupDownload = () => {
    const json = serviceDonnees.exporterSauvegardeJson(workspace);
    const blob = new Blob([json], { type: 'application/json' });
    telechargerBlob(blob, `clairlivre_sauvegarde_${new Date().toISOString().slice(0, 10)}.json`);
    marquerSauvegardeTelechargee();
    afficherNotification({
      title: up.sauvegardeTelechargeeTitre,
      description: t(up.sauvegardeTelechargeeDesc, { version: VERSION_SCHEMA_ACTUELLE }),
      variant: 'succes',
    });
  };

  const handleBackupRestore = async (file: File) => {
    try {
      const text = await file.text();
      const { snapshot, migratedFrom, checksumVerified } = serviceDonnees.analyserSauvegardeJson(text);
      restaurerSauvegardeEspace(snapshot);
      afficherNotification({
        title: up.sauvegardeRestaureeTitre,
        description: `${checksumVerified ? up.empreinteVerifiee : up.formatHistorique}${
          migratedFrom !== null
            ? t(up.migrationEffectuee, { from: migratedFrom, to: VERSION_SCHEMA_ACTUELLE })
            : ''
        }`,
        variant: 'succes',
      });
    } catch (err) {
      afficherNotification({
        title: up.restaurationEchouee,
        description: err instanceof Error ? err.message : up.erreurGenerique,
        variant: 'erreur',
      });
    }
  };

  const handleBulkImportCustomers = async (file: File) => {
    try {
      const { rows } = await analyserTableurImporte(file);
      let added = 0;
      for (const [idx, r] of rows.entries()) {
        const name = r.Nom || r.name || r['Raison sociale'] || Object.values(r)[0];
        if (!name) continue;
        const resultat = await enregistrerClient({
          id: identifiantSuivantMoteur('cust_imp'),
          code: `CLI-IMP-${idx + 1}`,
          name: String(name),
          email: String(r.Email || r.email || ''),
          phone: String(r.Telephone || r.phone || ''),
          address: String(r.Adresse || r.city || company.settings.city || ''),
          city: String(r.Ville || company.settings.city || ''),
          paymentTermsDays: 30,
          currency: baseCurrency,
          defaultTaxId,
          category: 'commerce',
          isActive: true,
          createdAt: todayIso,
        });
        if (!resultat.ok) {
          afficherNotification({
            title: up.importEchoue,
            description: `${added} client(s) importé(s). ${resultat.error || "L’enregistrement a échoué."}`,
            variant: 'erreur',
          });
          return;
        }
        added += 1;
      }
      afficherNotification({ title: t(up.clientsImportes, { count: added }), variant: 'succes' });
    } catch (err) {
      afficherNotification({
        title: up.importEchoue,
        description: err instanceof Error ? err.message : up.erreurGenerique,
        variant: 'erreur',
      });
    }
  };

  return (
    <div className="space-y-6">
      <EntetePage
        title={up.titre}
        subtitle={up.sousTitre}
        actions={
          <div className="flex items-center gap-2 text-xs">
            <span className="text-slate-500">{up.testerRole}</span>
            <select
              value={currentUserRole}
              onChange={(e) => definirRoleUtilisateurActuel(e.target.value as TypeRole)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold"
            >
              {LISTE_ROLES.map((r) => (
                <option key={r} value={r}>
                  {roles[r] || r}
                </option>
              ))}
            </select>
          </div>
        }
      />

      <OngletsSegmentes
        activeTab={tab}
        onChange={setTab}
        tabs={[
          { id: 'audit', label: up.tabAudit, count: auditLogsAffiches.length },
          { id: 'integrite', label: up.tabIntegrite },
          { id: 'utilisateurs', label: up.tabUtilisateurs, count: company.users.length },
          { id: 'invitations', label: up.tabInvitations, count: (company.invitations || []).length },
          { id: 'matrice', label: up.tabMatrice },
          { id: 'sauvegarde', label: up.tabSauvegarde },
        ]}
      />

      {tab === 'audit' && (
        <div className="space-y-3">
          {!auditLogsServeur && !erreurAuditServeur && (
            <p className="text-xs text-slate-500">{up.chargementAudit}</p>
          )}
          {erreurAuditServeur && (
            <div
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200"
            >
              {erreurAuditServeur}
            </div>
          )}
          <div className="flex justify-end gap-2">
            <BoutonSecondaire
              onClick={() =>
                exporterVersExcel(
                  'piste_audit.xlsx',
                  up.feuilleAudit,
                  auditLogsAffiches.map((a) => ({
                    [up.excelCols.date]: a.timestamp,
                    [up.excelCols.utilisateur]: a.userName,
                    [up.excelCols.role]: roles[a.userRole] || a.userRole,
                    [up.excelCols.action]: a.action,
                    [up.excelCols.entite]: a.entityType,
                    [up.excelCols.reference]: a.entityLabel,
                    [up.excelCols.apres]: a.afterSummary || '',
                  }))
                )
              }
            >
              <Download className="w-3.5 h-3.5" /> {up.exporterAuditExcel}
            </BoutonSecondaire>
            <BoutonSecondaire
              onClick={() =>
                exporterVersCsv(
                  'piste_audit.csv',
                  auditLogsAffiches.map((a) => ({
                    [up.excelCols.date]: a.timestamp,
                    [up.excelCols.utilisateur]: a.userName,
                    [up.excelCols.action]: a.action,
                    [up.excelCols.reference]: a.entityLabel,
                  }))
                )
              }
            >
              <Download className="w-3.5 h-3.5" /> {up.csvBtn}
            </BoutonSecondaire>
          </div>

          <TableauDonnees
            data={auditLogsAffiches}
            searchPlaceholder={up.rechercherAudit}
            searchFilter={(a, q) =>
              a.userName.toLowerCase().includes(q) ||
              a.entityLabel.toLowerCase().includes(q) ||
              a.action.toLowerCase().includes(q)
            }
            columns={[
              {
                key: 'ts',
                header: up.colHorodatage,
                render: (a) => (
                  <span className="font-mono text-xs">
                    {formaterDateFr(a.timestamp)} {a.timestamp.slice(11, 16)}
                  </span>
                ),
              },
              {
                key: 'user',
                header: up.colUserRole,
                render: (a) => (
                  <div>
                    <div className="text-xs font-semibold">{a.userName}</div>
                    <div className="text-[11px] text-slate-400">{roles[a.userRole] || a.userRole}</div>
                  </div>
                ),
              },
              {
                key: 'act',
                header: up.colAction,
                render: (a) => <BadgeStatut status={a.action === 'extourne' ? 'extournée' : 'validée'} />,
              },
              {
                key: 'ent',
                header: up.colObjetRef,
                render: (a) => (
                  <div className="text-xs">
                    <span className="text-slate-500">{a.entityType}</span> ·{' '}
                    <span className="font-mono font-semibold">{a.entityLabel}</span>
                  </div>
                ),
              },
              {
                key: 'diff',
                header: up.colAvantApres,
                render: (a) => (
                  <div className="text-[11px] text-slate-500">
                    {a.beforeSummary ? `${a.beforeSummary} → ` : ''}
                    {a.afterSummary || '—'}
                  </div>
                ),
              },
            ]}
          />
        </div>
      )}

      {tab === 'integrite' && (
        <div className="space-y-4">
          <div
            className={`p-4 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
              integrityReport.allPassed
                ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-100'
                : integrityOnlyPartial
                  ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-100'
                : 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-800 text-red-900 dark:text-red-100'
            }`}
          >
            <div className="flex items-start gap-2.5 text-xs">
              {integrityReport.allPassed ? (
                <ShieldCheck className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              ) : integrityOnlyPartial ? (
                <ShieldAlert className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              ) : (
                <ShieldAlert className="w-5 h-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
              )}
              <div>
                <div className="font-bold text-sm">
                  {integrityReport.allPassed
                    ? up.integriteOk
                    : integrityOnlyPartial
                      ? up.integritePartielle
                      : up.integriteKo}
                </div>
                <div className="mt-1 opacity-85 font-mono">
                  {t(up.integriteResume, {
                    journalCount: integrityReport.journalChain.totalChecked,
                    journalHash: integrityReport.journalChain.headHash.slice(0, 14),
                    auditCount: integrityReport.auditChain.totalChecked,
                    auditHash: integrityReport.auditChain.headHash.slice(0, 14),
                  })}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap gap-2 shrink-0">
              <BoutonSecondaire onClick={handleSimulateTamper}>
                <ShieldAlert className="w-3.5 h-3.5" /> {up.simulerAlteration}
              </BoutonSecondaire>
              {tamperReport && (
                <BoutonSecondaire onClick={() => setTamperReport(null)}>{up.fermerSimulation}</BoutonSecondaire>
              )}
            </div>
          </div>

          {tamperReport && (
            <Carte title={up.resultatSimulationTitre}>
              <div className="space-y-2 text-xs">
                <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800 text-red-900 dark:text-red-200">
                  <div className="font-bold">{up.alterationInterceptee}</div>
                  <ul className="mt-1.5 list-disc pl-4 space-y-1">
                    <li>
                      {up.chaineEcritures}{' '}
                      <strong>
                        {!tamperReport.journalChain.valid
                          ? up.rompue
                          : tamperReport.journalChain.contentHashesUnverifiable > 0
                            ? up.empreinteNonVerifiable
                            : up.valide}
                      </strong>
                      {tamperReport.journalChain.reason ? ` — ${tamperReport.journalChain.reason}` : ''}
                    </li>
                    <li>
                      {up.chaineAudit} <strong>{tamperReport.auditChain.valid ? up.valide : up.rompue}</strong>
                      {tamperReport.auditChain.reason ? ` — ${tamperReport.auditChain.reason}` : ''}
                    </li>
                    <li>
                      {t(up.reconciliationsValidees, {
                        ok: tamperReport.checks.filter((c) => c.passed).length,
                        total: tamperReport.checks.length,
                      })}
                    </li>
                  </ul>
                </div>
              </div>
            </Carte>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Carte title={up.carteChaineJournal}>
              <div className="space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-500">{up.statutChaine}</span>
                  <BadgeStatut
                    status={
                      integrityReport.journalChain.valid &&
                      integrityReport.journalChain.contentHashesUnverifiable === 0
                        ? 'validée'
                        : 'en_retard'
                    }
                  />
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">{up.ecrituresChainees}</span>
                  <span className="font-mono tabular-nums font-semibold">
                    {integrityReport.journalChain.totalChecked}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500 shrink-0">{up.empreinteTete}</span>
                  <span className="font-mono text-[11px] truncate">{integrityReport.journalChain.headHash}</span>
                </div>
                {integrityReport.journalChain.reason && (
                  <p className="text-red-600 dark:text-red-400 font-medium">{integrityReport.journalChain.reason}</p>
                )}
                {integrityReport.journalChain.contentHashesUnverifiable > 0 && (
                  <p className="text-amber-700 dark:text-amber-300 font-medium">
                    {t(up.hashesContenuNonVerifiables, {
                      count: integrityReport.journalChain.contentHashesUnverifiable,
                    })}
                  </p>
                )}
              </div>
            </Carte>

            <Carte title={up.carteChaineAudit}>
              <div className="space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-500">{up.statutChaine}</span>
                  <BadgeStatut status={integrityReport.auditChain.valid ? 'validée' : 'en_retard'} />
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">{up.evenementsChaines}</span>
                  <span className="font-mono tabular-nums font-semibold">
                    {integrityReport.auditChain.totalChecked}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500 shrink-0">{up.empreinteTete}</span>
                  <span className="font-mono text-[11px] truncate">{integrityReport.auditChain.headHash}</span>
                </div>
                {integrityReport.auditChain.reason && (
                  <p className="text-red-600 dark:text-red-400 font-medium">{integrityReport.auditChain.reason}</p>
                )}
              </div>
            </Carte>
          </div>

          <Carte title={up.controlesReconciliationTitre}>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <th className="py-2 text-left">{up.colControle}</th>
                    <th className="py-2 text-right">{up.colSourceAux}</th>
                    <th className="py-2 text-right">{up.colGrandLivre}</th>
                    <th className="py-2 text-right">{up.colEcart}</th>
                    <th className="py-2 text-right">{up.colStatut}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {integrityReport.checks.map((chk) => (
                    <tr key={chk.code}>
                      <td className="py-2.5 pr-3">
                        <div className="font-semibold">{chk.label}</div>
                        <div className="text-[11px] text-slate-400">{chk.details}</div>
                      </td>
                      <td className="py-2.5 text-right font-mono tabular-nums">
                        {formaterMontant(chk.leftCents, baseCurrency)}
                      </td>
                      <td className="py-2.5 text-right font-mono tabular-nums">
                        {formaterMontant(chk.rightCents, baseCurrency)}
                      </td>
                      <td className="py-2.5 text-right font-mono tabular-nums font-semibold">
                        {formaterMontant(chk.diffCents, baseCurrency)}
                      </td>
                      <td className="py-2.5 text-right">
                        <BadgeStatut status={chk.passed ? 'validée' : 'en_retard'} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Carte>

          <div className="p-3.5 rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-amber-900 dark:text-amber-100 text-xs flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
            <div>
              <strong>{up.infoIntegriteTitre}</strong> {up.infoIntegriteTexte}
            </div>
          </div>
        </div>
      )}

      {tab === 'utilisateurs' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          <Carte
            className="lg:col-span-4"
            title={up.inviterAjouterTitre}
            subtitle={up.inviterAjouterSousTitre}
          >
            <div className="mb-3 grid grid-cols-2 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800/70 text-xs">
              <button
                type="button"
                onClick={() => {
                  setModeAjout('inviter');
                  setErreurCreationDirecte(null);
                }}
                className={`py-1.5 px-2 rounded-md font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  modeAjout === 'inviter'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {up.modeInviter}
              </button>
              <button
                type="button"
                onClick={() => {
                  setModeAjout('direct');
                  setErreurCreationDirecte(null);
                }}
                className={`py-1.5 px-2 rounded-md font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  modeAjout === 'direct'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {up.modeDirect}
              </button>
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setErreurCreationDirecte(null);
                if (!newName.trim() || !newEmail.trim()) return;
                if (modeAjout === 'inviter') {
                  setCreationDirecteEnCours(true);
                  setDernierCodeInvite(null);
                  try {
                    const res = await creerInvitationUtilisateur({
                      recipientName: newName,
                      email: newEmail,
                      role: newRole,
                    });
                    if (!res.ok || !res.invitation) {
                      setErreurCreationDirecte(
                        res.error || "Impossible d'enregistrer l'invitation sur le serveur."
                      );
                      return;
                    }
                    setDernierCodeInvite(res.invitation.code);
                    setNewName('');
                    setNewEmail('');
                  } finally {
                    setCreationDirecteEnCours(false);
                  }
                } else {
                  const evalMdp = evaluerRobustesseMotDePasse(newTempPassword, {
                    email: newEmail,
                    fullName: newName,
                    username: newUsername,
                  });
                  if (!evalMdp.valide) {
                    setErreurCreationDirecte(evalMdp.erreurs[0] || up.errMdpTempCriteres);
                    return;
                  }
                  setCreationDirecteEnCours(true);
                  setDernierMdpTempCree(null);
                  try {
                    const mdpSoumis = newTempPassword;
                    const nomSoumis = newName.trim();
                    const emailSoumis = newEmail.trim();
                    const res = await creerMembreDirectServeur({
                      fullName: nomSoumis,
                      email: emailSoumis,
                      username: newUsername.trim() || undefined,
                      role: newRole,
                      temporaryPassword: mdpSoumis,
                      mustChangePassword: newMustChangePassword,
                    });
                    if (!res.ok) {
                      setErreurCreationDirecte(res.error || up.errCreerMembre);
                      return;
                    }
                    setDernierMdpTempCree({
                      name: nomSoumis,
                      email: emailSoumis,
                      password: mdpSoumis,
                    });
                    setNewName('');
                    setNewEmail('');
                    setNewUsername('');
                    setNewTempPassword('');
                    setNewMustChangePassword(true);
                  } finally {
                    setCreationDirecteEnCours(false);
                  }
                }
              }}
              className="space-y-3 text-xs"
            >
              <div>
                <label className="block font-semibold mb-1">{up.nomCompletReq}</label>
                <input
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder={up.nomCompletPlaceholder}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">{up.courrielReq}</label>
                <input
                  required
                  type="email"
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  placeholder={up.courrielPlaceholder}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              {modeAjout === 'direct' && (
                <div>
                  <label className="block font-semibold mb-1">{up.usernameOpt}</label>
                  <input
                    value={newUsername}
                    onChange={(e) => setNewUsername(e.target.value)}
                    placeholder={up.usernamePlaceholder}
                    className="w-full px-3 py-2 font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
              )}
              <div>
                <label className="block font-semibold mb-1">{up.roleAttribue}</label>
                <select
                  value={newRole}
                  onChange={(e) => setNewRole(e.target.value as TypeRole)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  {LISTE_ROLES.map((r) => (
                    <option key={r} value={r}>
                      {roles[r] || r}
                    </option>
                  ))}
                </select>
              </div>
              {modeAjout === 'direct' && (
                <div className="space-y-2.5 pt-1 border-t border-slate-200 dark:border-slate-800">
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <label htmlFor="direct-temp-mdp" className="font-semibold">
                        {up.mdpTempInitial}
                      </label>
                      <button
                        type="button"
                        onClick={() => setNewTempPassword(genererMotDePasseSecurise())}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                      >
                        <Sparkles className="w-3 h-3" /> {up.genererBtn}
                      </button>
                    </div>
                    <ChampMotDePasse
                      id="direct-temp-mdp"
                      autoComplete="new-password"
                      required
                      minLength={8}
                      value={newTempPassword}
                      onChange={(e) => setNewTempPassword(e.target.value)}
                      placeholder={up.mdpTempPlaceholder}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>

                  <IndicateurRobustesseMotDePasse
                    password={newTempPassword}
                    email={newEmail}
                    fullName={newName}
                    username={newUsername}
                  />

                  <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={newMustChangePassword}
                      onChange={(e) => setNewMustChangePassword(e.target.checked)}
                      className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                    />
                    <span>{up.exigerChangementConnexion}</span>
                  </label>
                </div>
              )}

              {erreurCreationDirecte && (
                <div
                  role="alert"
                  className="p-2.5 rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300"
                >
                  {erreurCreationDirecte}
                </div>
              )}

              <BoutonPrincipal type="submit" disabled={creationDirecteEnCours} className="w-full">
                {modeAjout === 'inviter' ? (
                  <>
                    <MailPlus className="w-3.5 h-3.5" /> {up.genererInvitationBtn}
                  </>
                ) : (
                  <>
                    <UserPlus className="w-3.5 h-3.5" />
                    {creationDirecteEnCours ? up.creationEnCours : up.creerAccesDirect}
                  </>
                )}
              </BoutonPrincipal>
            </form>

            {modeAjout === 'inviter' && dernierCodeInvite && (
              <div className="mt-4 p-3 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 text-xs space-y-2">
                <div className="font-semibold text-emerald-900 dark:text-emerald-100">
                  {up.codeInvitePret}
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                    {dernierCodeInvite}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(dernierCodeInvite);
                      setCodeCopieId('latest');
                      setTimeout(() => setCodeCopieId(null), 2000);
                    }}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-900 text-[11px] font-semibold cursor-pointer"
                  >
                    {codeCopieId === 'latest' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    {codeCopieId === 'latest' ? up.copie : up.copier}
                  </button>
                </div>
                <p className="text-[11px] text-emerald-800 dark:text-emerald-200">
                  {up.codeInviteAide}
                </p>
              </div>
            )}

            {modeAjout === 'direct' && dernierMdpTempCree && (
              <div className="mt-4 p-3 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 text-xs space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="font-semibold text-emerald-900 dark:text-emerald-100">
                    {t(up.accesCreePour, { nom: dernierMdpTempCree.name })}
                  </div>
                  <button
                    type="button"
                    onClick={() => setDernierMdpTempCree(null)}
                    className="text-[11px] text-slate-500 hover:underline cursor-pointer"
                  >
                    {up.masquer}
                  </button>
                </div>
                <div className="text-[11px] text-slate-600 dark:text-slate-300">
                  {t(up.transmettreMdpUneFois, { email: dernierMdpTempCree.email })}
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-bold text-slate-900 dark:text-slate-100 break-all">
                    {dernierMdpTempCree.password}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(dernierMdpTempCree.password);
                      setCodeCopieId('direct-temp');
                      setTimeout(() => setCodeCopieId(null), 2000);
                    }}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-900 text-[11px] font-semibold shrink-0 cursor-pointer"
                  >
                    {codeCopieId === 'direct-temp' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    {codeCopieId === 'direct-temp' ? up.copie : up.copier}
                  </button>
                </div>
              </div>
            )}
          </Carte>

          <div className="lg:col-span-8 space-y-5">
            <TableauDonnees
              data={company.users}
              columns={[
                {
                  key: 'name',
                  header: up.colUtilisateur,
                  render: (u) => (
                    <div className="flex items-center gap-2.5">
                      <AvatarUtilisateur name={u.name} avatarDataUrl={u.avatarDataUrl} size="sm" />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold truncate">{u.name}</div>
                        <div className="text-[11px] text-slate-400 truncate">{u.email}</div>
                      </div>
                    </div>
                  ),
                },
                {
                  key: 'role',
                  header: up.colRole,
                  render: (u) => <span className="text-xs font-medium">{roles[u.role] || u.role}</span>,
                },
                {
                  key: '2fa',
                  header: up.col2FA,
                  render: (u) => (
                    <button
                      type="button"
                      onClick={() => enregistrerCompteUtilisateur({ ...u, twoFactorEnabled: !u.twoFactorEnabled })}
                      className="inline-flex items-center gap-1 text-xs cursor-pointer"
                    >
                      <KeyRound className={`w-3.5 h-3.5 ${u.twoFactorEnabled ? 'text-emerald-600' : 'text-slate-400'}`} />
                      {u.twoFactorEnabled ? up.twoFaActivee : up.twoFaDesactivee}
                    </button>
                  ),
                },
                { key: 'st', header: up.colStatut, render: (u) => <BadgeStatut status={u.isActive ? 'actif' : 'brouillon'} /> },
                {
                  key: 'profil',
                  header: up.colSessionAcces,
                  align: 'right',
                  render: (u) => (
                    <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                      {estCibleMdpAutorisee(u) && (
                        <button
                          type="button"
                          onClick={() => {
                            setMembreModaleMdp(u);
                            setModeReinitMembre('temp_password');
                            setMdpTempMembre('');
                            setExigerChangementMembre(true);
                            setRevoquerSessionsMembre(true);
                            setCanalReinitMembre('auto');
                            setErreurReinitMembre(null);
                            setConfirmationMdpTempMembre(null);
                          }}
                          aria-label={up.motDePasseBtn}
                          title={up.motDePasseBtn}
                          className="inline-flex items-center justify-center p-1.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 shrink-0 cursor-pointer"
                        >
                          <Lock className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          changerUtilisateurConnecte(u.id);
                          definirRoute('profil');
                        }}
                        title={u.id === currentUserId ? up.monProfilBtn : up.ouvrirProfilBtn}
                        aria-label={u.id === currentUserId ? up.monProfilBtn : up.ouvrirProfilBtn}
                        className="inline-flex items-center justify-center w-8 h-8 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 shrink-0 cursor-pointer"
                      >
                        <Settings className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ),
                },
              ]}
            />

            <Carte
              title={up.invitationsTitre}
              subtitle={up.invitationsSousTitre}
              action={
                <BoutonSecondaire onClick={() => setTab('invitations')}>
                  <MailPlus className="w-3.5 h-3.5" /> {up.tabInvitations} ({(company.invitations || []).length})
                </BoutonSecondaire>
              }
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                <span>
                  {(company.invitations || []).length === 0
                    ? up.aucuneInvitation
                    : `${(company.invitations || []).filter((inv) => statutEffectifInvitation(inv) === 'en_attente').length} ${up.filtreStatutAttente.toLowerCase()} · ${(company.invitations || []).filter((inv) => inv.status === 'acceptée').length} ${up.filtreStatutAcceptee.toLowerCase()} · ${(company.invitations || []).filter((inv) => statutEffectifInvitation(inv) === 'expirée').length} ${up.filtreStatutExpiree.toLowerCase()}`}
                </span>
              </div>
            </Carte>
          </div>
        </div>
      )}

      {tab === 'invitations' && (() => {
        const destBruts = parserDestinatairesInvitations(invMasseTexte);
        const validationLot = validerDestinatairesInvitations(
          destBruts,
          company.users,
          company.invitations || []
        );
        const motifLabels: Record<string, string> = {
          invalid_email: up.motifEmailInvalide,
          duplicate_input: up.motifDoublonSaisie,
          already_member: up.motifDejaMembre,
          already_invited: up.motifDejaInvite,
        };
        const invitationsAvecStatut = (company.invitations || []).map((inv) => ({
          ...inv,
          effectiveStatus: statutEffectifInvitation(inv),
        }));
        const invitationsFiltrees =
          invFiltreStatut === 'toutes'
            ? invitationsAvecStatut
            : invitationsAvecStatut.filter((inv) => inv.effectiveStatus === invFiltreStatut);

        const importerDestinatairesFichier = async (file: File) => {
          try {
            const { rows } = await analyserTableurImporte(file);
            const extraits = extraireDestinatairesDepuisTableur(rows);
            if (extraits.length === 0) {
              afficherNotification({
                title: up.importEchoue,
                description: 'Aucune adresse e-mail détectée dans ce fichier.',
                variant: 'erreur',
              });
              return;
            }
            const lignes = extraits.map((d) =>
              d.recipientName ? `${d.recipientName} <${d.email}>` : d.email
            );
            setInvMasseTexte((prev) => (prev.trim() ? `${prev.trim()}\n${lignes.join('\n')}` : lignes.join('\n')));
          } catch (err) {
            afficherNotification({
              title: up.importEchoue,
              description: err instanceof Error ? err.message : up.erreurGenerique,
              variant: 'erreur',
            });
          }
        };

        const envoyerLotInvitations = async (e: React.FormEvent) => {
          e.preventDefault();
          if (validationLot.valides.length === 0) return;
          setInvMasseEnCours(true);
          setInvMasseResultat(null);
          try {
            const res = await creerInvitationsLot({
              items: validationLot.valides,
              defaultRole: invMasseRole,
              defaultCustomPermissions: invMassePerms.length > 0 ? invMassePerms : undefined,
            });
            setInvMasseResultat({ created: res.created, rejected: res.rejected });
            if (res.ok && res.created.length > 0) {
              setInvMasseTexte('');
            }
          } finally {
            setInvMasseEnCours(false);
          }
        };

        return (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            <Carte
              className="lg:col-span-5"
              title={up.invMasseTitre}
              subtitle={up.invMasseSousTitre}
            >
              <form onSubmit={envoyerLotInvitations} className="space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="font-semibold">{up.emailsMultiplesLabel}</label>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        exporterVersCsv('modele_invitations_clairlivre.csv', [
                          { Nom: 'Alice Dupont', Email: 'alice@entreprise.com' },
                          { Nom: 'Bob Martin', Email: 'bob@entreprise.com' },
                        ])
                      }
                      className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-[11px] font-medium cursor-pointer"
                    >
                      <Download className="w-3 h-3" /> {up.modeleCsvDestBtn}
                    </button>
                    <label className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-[11px] font-medium cursor-pointer">
                      <input
                        type="file"
                        accept=".csv,.xlsx,.xls"
                        className="hidden"
                        onChange={(ev) => {
                          const f = ev.target.files?.[0];
                          if (f) void importerDestinatairesFichier(f);
                          ev.target.value = '';
                        }}
                      />
                      <FileUp className="w-3 h-3" /> {up.importerFichierDestBtn}
                    </label>
                  </div>
                </div>

                <textarea
                  rows={5}
                  value={invMasseTexte}
                  onChange={(e) => setInvMasseTexte(e.target.value)}
                  placeholder={up.emailsMultiplesPlaceholder}
                  className="w-full px-3 py-2 font-mono text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />

                <div>
                  <label className="block font-semibold mb-1">{up.roleAttribue}</label>
                  <select
                    value={invMasseRole}
                    onChange={(e) => setInvMasseRole(e.target.value as TypeRole)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    {LISTE_ROLES.map((r) => (
                      <option key={r} value={r}>
                        {roles[r] || r}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <div className="font-semibold mb-1.5">{up.permissionsOptionnellesLabel}</div>
                  <div className="grid grid-cols-2 gap-1.5 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50">
                    {MODULES_PERMISSIONS_CUSTOM.map((perm) => {
                      const checked = invMassePerms.includes(perm.id);
                      return (
                        <label
                          key={perm.id}
                          className="inline-flex items-center gap-1.5 text-[11px] text-slate-700 dark:text-slate-300 cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              setInvMassePerms((prev) =>
                                e.target.checked ? [...prev, perm.id] : prev.filter((p) => p !== perm.id)
                              );
                            }}
                            className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                          />
                          <span className="truncate">{perm.label}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>

                {destBruts.length > 0 && (
                  <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 space-y-1.5">
                    <div className="font-semibold text-slate-800 dark:text-slate-200">
                      {t(up.apercuLotTitre, {
                        valides: validationLot.valides.length,
                        rejetes: validationLot.rejetes.length,
                      })}
                    </div>
                    {validationLot.rejetes.length > 0 && (
                      <ul className="space-y-1 max-h-28 overflow-y-auto text-[11px] text-amber-700 dark:text-amber-300">
                        {validationLot.rejetes.map((rej, idx) => (
                          <li key={`${rej.email}-${idx}`} className="flex justify-between gap-2">
                            <span className="font-mono truncate">{rej.email}</span>
                            <span className="shrink-0 font-medium">{motifLabels[rej.reasonCode] || rej.reasonCode}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}

                {invMasseResultat && (
                  <div className="p-2.5 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 space-y-1.5">
                    <div className="font-semibold text-emerald-900 dark:text-emerald-100">
                      {t(up.resultatLotResume, {
                        created: invMasseResultat.created.length,
                        rejected: invMasseResultat.rejected.length,
                      })}
                    </div>
                    {invMasseResultat.rejected.length > 0 && (
                      <ul className="space-y-0.5 text-[11px] text-amber-800 dark:text-amber-200">
                        {invMasseResultat.rejected.map((r, i) => (
                          <li key={`${r.email}-${i}`}>
                            <span className="font-mono">{r.email}</span> : {r.reason}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}

                <BoutonPrincipal
                  type="submit"
                  disabled={invMasseEnCours || validationLot.valides.length === 0}
                  className="w-full"
                >
                  <MailPlus className="w-3.5 h-3.5" />
                  {invMasseEnCours
                    ? up.envoiLotEnCours
                    : t(up.envoyerLotBtn, { count: validationLot.valides.length })}
                </BoutonPrincipal>
              </form>
            </Carte>

            <div className="lg:col-span-7 space-y-4">
              <Carte
                title={up.invitationsTitre}
                subtitle={up.invitationsSousTitre}
                action={
                  <div className="flex flex-wrap gap-1">
                    {(
                      [
                        { id: 'toutes', label: up.filtreStatutTous },
                        { id: 'en_attente', label: up.filtreStatutAttente },
                        { id: 'acceptée', label: up.filtreStatutAcceptee },
                        { id: 'expirée', label: up.filtreStatutExpiree },
                        { id: 'révoquée', label: up.filtreStatutRevoquee },
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setInvFiltreStatut(f.id)}
                        className={`px-2 py-1 rounded text-[11px] font-medium border cursor-pointer transition-colors ${
                          invFiltreStatut === f.id
                            ? 'bg-emerald-600 text-white border-emerald-600'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                }
              >
                {invitationsFiltrees.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                    {up.aucuneInvitation}
                  </div>
                ) : (
                  <TableauDonnees
                    data={invitationsFiltrees}
                    pageSize={8}
                    searchPlaceholder={up.filtrerInvitations}
                    searchFilter={(inv, q) =>
                      inv.recipientName.toLowerCase().includes(q) ||
                      inv.email.toLowerCase().includes(q) ||
                      inv.code.toLowerCase().includes(q)
                    }
                    columns={[
                      {
                        key: 'dest',
                        header: up.colDestinataire,
                        render: (inv) => (
                          <div>
                            <div className="text-xs font-semibold">{inv.recipientName}</div>
                            <div className="text-[11px] text-slate-400">{inv.email}</div>
                          </div>
                        ),
                      },
                      {
                        key: 'role',
                        header: up.colRole,
                        render: (inv) => (
                          <div>
                            <div className="text-xs font-medium">{roles[inv.role] || inv.role}</div>
                            {Array.isArray(inv.customPermissions) && inv.customPermissions.length > 0 && (
                              <div className="text-[10px] text-slate-400">
                                +{inv.customPermissions.length} perm.
                              </div>
                            )}
                          </div>
                        ),
                      },
                      {
                        key: 'code',
                        header: up.colCode,
                        render: (inv) => (
                          <div className="flex items-center gap-1">
                            <span className="font-mono text-[11px] font-semibold">{inv.code}</span>
                            {inv.effectiveStatus === 'en_attente' && (
                              <>
                                <button
                                  type="button"
                                  title={up.copierCodeTitle}
                                  onClick={() => {
                                    navigator.clipboard?.writeText(inv.code);
                                    setCodeCopieId(inv.id);
                                    setTimeout(() => setCodeCopieId(null), 1800);
                                  }}
                                  className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
                                >
                                  {codeCopieId === inv.id ? (
                                    <Check className="w-3 h-3 text-emerald-600" />
                                  ) : (
                                    <Copy className="w-3 h-3" />
                                  )}
                                </button>
                                <button
                                  type="button"
                                  title={up.copierLienBtn}
                                  onClick={() => {
                                    const url = construireLienActivationInvitation(
                                      inv.code,
                                      typeof window !== 'undefined' ? window.location.origin : ''
                                    );
                                    navigator.clipboard?.writeText(url);
                                    setLienCopieId(inv.id);
                                    setTimeout(() => setLienCopieId(null), 1800);
                                  }}
                                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-[10px] font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
                                >
                                  {lienCopieId === inv.id ? (
                                    <>
                                      <Check className="w-2.5 h-2.5 text-emerald-600" /> {up.lienCopie}
                                    </>
                                  ) : (
                                    <>
                                      <Link2 className="w-2.5 h-2.5" /> {up.copierLienBtn}
                                    </>
                                  )}
                                </button>
                              </>
                            )}
                          </div>
                        ),
                      },
                      {
                        key: 'exp',
                        header: up.colExpireLe,
                        render: (inv) => (
                          <span className="font-mono tabular-nums text-xs text-slate-500">
                            {formaterDateFr(inv.expiresAt)}
                          </span>
                        ),
                      },
                      {
                        key: 'statut',
                        header: up.colStatut,
                        render: (inv) =>
                          inv.effectiveStatus === 'acceptée' && inv.hasActiveMembership === false ? (
                            <span className="text-[11px] font-medium text-amber-700 dark:text-amber-400">
                              Acceptée — aucun accès actif
                            </span>
                          ) : (
                            <BadgeStatut status={inv.effectiveStatus} />
                          ),
                      },
                      {
                        key: 'act',
                        header: up.colActionSimple,
                        align: 'right',
                        render: (inv) => (
                          <div className="inline-flex items-center justify-end gap-1">
                            {(inv.effectiveStatus === 'en_attente' || inv.effectiveStatus === 'expirée') && (
                              <button
                                type="button"
                                disabled={invRenvoiIdEnCours === inv.id}
                                onClick={async () => {
                                  setInvRenvoiIdEnCours(inv.id);
                                  try {
                                    await renvoyerInvitationUtilisateur(inv.id);
                                  } finally {
                                    setInvRenvoiIdEnCours(null);
                                  }
                                }}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer disabled:opacity-50"
                              >
                                <RefreshCw className="w-3 h-3" /> {up.renvoyerBtn}
                              </button>
                            )}
                            {inv.effectiveStatus === 'en_attente' && (
                              <button
                                type="button"
                                onClick={() => void revoquerInvitationUtilisateur(inv.id)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-red-200 dark:border-red-900/70 text-[11px] font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 whitespace-nowrap cursor-pointer"
                              >
                                <XCircle className="w-3 h-3" /> {up.revoquerBtn}
                              </button>
                            )}
                            {inv.effectiveStatus !== 'en_attente' && inv.effectiveStatus !== 'expirée' && (
                              <span className="text-[11px] text-slate-400">—</span>
                            )}
                          </div>
                        ),
                      },
                    ]}
                  />
                )}
              </Carte>
            </div>
          </div>
        );
      })()}

      {tab === 'matrice' && (
        <Carte title={up.matriceTitre}>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2 text-left">{up.matriceColRole}</th>
                  <th className="py-2 text-center">{up.matriceColVentes}</th>
                  <th className="py-2 text-center">{up.matriceColAchats}</th>
                  <th className="py-2 text-center">{up.matriceColGrandLivre}</th>
                  <th className="py-2 text-center">{up.matriceColUtilisateurs}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {LISTE_ROLES.map((role) => (
                  <tr key={role}>
                    <td className="py-2.5 font-semibold flex items-center gap-1.5">
                      <Shield className="w-3.5 h-3.5 text-emerald-600" /> {roles[role] || role}
                    </td>
                    <td className="py-2.5 text-center">
                      {['Propriétaire', 'Administrateur', 'Comptable', 'Gestionnaire de ventes', 'Caissier'].includes(role)
                        ? up.permComplet
                        : up.permLecture}
                    </td>
                    <td className="py-2.5 text-center">
                      {['Propriétaire', 'Administrateur', 'Comptable', "Gestionnaire d'achats", 'Employé'].includes(role)
                        ? up.permSaisieValidation
                        : up.permLecture}
                    </td>
                    <td className="py-2.5 text-center">
                      {['Propriétaire', 'Administrateur', 'Comptable', 'Comptable externe'].includes(role)
                        ? up.permComplet
                        : up.permAucun}
                    </td>
                    <td className="py-2.5 text-center">
                      {['Propriétaire', 'Administrateur'].includes(role) ? up.permComplet : up.permInterdit}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Carte>
      )}

      {tab === 'sauvegarde' && (
        <div className="space-y-4">
          {quotaInfo.isWarning && (
            <div className="p-3.5 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-100 text-xs flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
              <div>
                <strong>{t(up.alerteVolumeEleve, { pct: quotaInfo.percentUsed })}</strong> — {up.alerteVolumeDesc}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Carte title={t(up.carteSauvegardeTitre, { version: VERSION_SCHEMA_ACTUELLE })}>
              <p className="text-xs text-slate-500 mb-3">
                {up.carteSauvegardeDesc}
              </p>

              <div className="mb-4 p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-500">{up.versionSchema}</span>
                  <span className="font-mono font-semibold">v{VERSION_SCHEMA_ACTUELLE}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">{up.derniereSauvegarde}</span>
                  <span className="font-mono">
                    {workspace.lastBackupAt ? formaterDateFr(workspace.lastBackupAt) : up.jamaisEffectuee}
                  </span>
                </div>
                {weeklyBackupNeeded && (
                  <div className="text-amber-700 dark:text-amber-400 font-medium">
                    {up.rappelHebdoSauvegarde}
                  </div>
                )}
                <div>
                  <div className="flex justify-between text-[11px] text-slate-500 mb-1">
                    <span>{up.volumeSnapshotApi}</span>
                    <span className="font-mono tabular-nums">
                      {Math.round(quotaInfo.usedBytes / 1024)} KB ({quotaInfo.percentUsed} %)
                    </span>
                  </div>
                  <div className="h-1.5 w-full bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden">
                    <div
                      className={`h-full transition-all ${
                        quotaInfo.isCritical
                          ? 'bg-red-600'
                          : quotaInfo.isWarning
                            ? 'bg-amber-500'
                            : 'bg-emerald-600'
                      }`}
                      style={{ width: `${Math.max(2, quotaInfo.percentUsed)}%` }}
                    />
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <BoutonPrincipal onClick={handleBackupDownload}>
                  <Download className="w-4 h-4" /> {up.telechargerSauvegardeJson}
                </BoutonPrincipal>
                <label className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800">
                  <input
                    type="file"
                    accept=".json"
                    className="hidden"
                    onChange={(e) => e.target.files?.[0] && handleBackupRestore(e.target.files[0])}
                  />
                  <Upload className="w-4 h-4" /> {up.restaurerFichierJson}
                </label>
              </div>
            </Carte>

            <Carte title={up.carteImportMasseTitre}>
              <p className="text-xs text-slate-500 mb-4">
                {up.carteImportMasseDesc}
              </p>
              <label className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800">
                <input
                  type="file"
                  accept=".csv,.xlsx"
                  className="hidden"
                  onChange={(e) => e.target.files?.[0] && handleBulkImportCustomers(e.target.files[0])}
                />
                <FileUp className="w-4 h-4" /> {up.importerListeClients}
              </label>
            </Carte>
          </div>
        </div>
      )}
      <Modale
        open={Boolean(membreModaleMdp)}
        onClose={fermerModaleMdpMembre}
        title={membreModaleMdp ? t(up.modaleMdpTitreNom, { nom: membreModaleMdp.name }) : up.modaleMdpTitre}
        subtitle={
          membreModaleMdp
            ? `${membreModaleMdp.email} · ${roles[membreModaleMdp.role] || membreModaleMdp.role}`
            : undefined
        }
        maxWidthClass="max-w-lg"
      >
        {membreModaleMdp && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800/70">
              <button
                type="button"
                onClick={() => {
                  setModeReinitMembre('temp_password');
                  setErreurReinitMembre(null);
                  setConfirmationMdpTempMembre(null);
                }}
                className={`py-1.5 px-2 rounded-md font-semibold transition-colors cursor-pointer ${
                  modeReinitMembre === 'temp_password'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {up.ongletMdpTemp}
              </button>
              <button
                type="button"
                onClick={() => {
                  setModeReinitMembre('send_reset');
                  setErreurReinitMembre(null);
                  setConfirmationMdpTempMembre(null);
                }}
                className={`py-1.5 px-2 rounded-md font-semibold transition-colors cursor-pointer ${
                  modeReinitMembre === 'send_reset'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {up.ongletEnvoyerOtp}
              </button>
            </div>

            {modeReinitMembre === 'temp_password' ? (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setErreurReinitMembre(null);
                  const evalMdp = evaluerRobustesseMotDePasse(mdpTempMembre, {
                    email: membreModaleMdp.email,
                    fullName: membreModaleMdp.name,
                    username: membreModaleMdp.username,
                  });
                  if (!evalMdp.valide) {
                    setErreurReinitMembre(evalMdp.erreurs[0] || up.errMdpTempCriteres);
                    return;
                  }
                  setReinitEnCours(true);
                  try {
                    const mdpSoumis = mdpTempMembre;
                    const res = await reinitialiserMotDePasseMembre(membreModaleMdp.id, {
                      mode: 'temp_password',
                      temporaryPassword: mdpSoumis,
                      mustChangePassword: exigerChangementMembre,
                      revokeSessions: revoquerSessionsMembre,
                    });
                    if (!res.ok) {
                      setErreurReinitMembre(res.error || up.errReinitMdp);
                      return;
                    }
                    setConfirmationMdpTempMembre({
                      name: membreModaleMdp.name,
                      email: membreModaleMdp.email,
                      password: mdpSoumis,
                    });
                    setMdpTempMembre('');
                  } finally {
                    setReinitEnCours(false);
                  }
                }}
                className="space-y-3"
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label htmlFor="membre-mdp-temp" className="font-semibold">
                      {up.nouveauMdpTempLabel}
                    </label>
                    <button
                      type="button"
                      onClick={() => setMdpTempMembre(genererMotDePasseSecurise())}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                    >
                      <Sparkles className="w-3 h-3" /> {up.genererBtn}
                    </button>
                  </div>
                  <ChampMotDePasse
                    id="membre-mdp-temp"
                    autoComplete="new-password"
                    required
                    minLength={8}
                    value={mdpTempMembre}
                    onChange={(e) => setMdpTempMembre(e.target.value)}
                    placeholder={up.saisirOuGenererMdp}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>

                <IndicateurRobustesseMotDePasse
                  password={mdpTempMembre}
                  email={membreModaleMdp.email}
                  fullName={membreModaleMdp.name}
                  username={membreModaleMdp.username}
                />

                <div className="space-y-2 pt-1">
                  <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={exigerChangementMembre}
                      onChange={(e) => setExigerChangementMembre(e.target.checked)}
                      className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                    />
                    <span>{up.exigerChangementConnexion}</span>
                  </label>
                  <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={revoquerSessionsMembre}
                      onChange={(e) => setRevoquerSessionsMembre(e.target.checked)}
                      className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                    />
                    <span>{up.revoquerSessionsActives}</span>
                  </label>
                </div>

                {erreurReinitMembre && (
                  <div className="p-2.5 rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300">
                    {erreurReinitMembre}
                  </div>
                )}

                {confirmationMdpTempMembre && (
                  <div className="p-3 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 space-y-2">
                    <div className="font-semibold text-emerald-900 dark:text-emerald-100">
                      {t(up.mdpTempEnregistrePour, { nom: confirmationMdpTempMembre.name })}
                    </div>
                    <div className="text-[11px] text-slate-600 dark:text-slate-300">
                      {up.communiquezMdpSecurise}
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-bold text-slate-900 dark:text-slate-100 break-all">
                        {confirmationMdpTempMembre.password}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText(confirmationMdpTempMembre.password);
                          setCodeCopieId('modal-temp');
                          setTimeout(() => setCodeCopieId(null), 2000);
                        }}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-900 text-[11px] font-semibold shrink-0 cursor-pointer"
                      >
                        {codeCopieId === 'modal-temp' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                        {codeCopieId === 'modal-temp' ? up.copie : up.copier}
                      </button>
                    </div>
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-2">
                  <BoutonSecondaire type="button" onClick={fermerModaleMdpMembre}>
                    {up.fermer}
                  </BoutonSecondaire>
                  <BoutonPrincipal type="submit" disabled={reinitEnCours}>
                    <KeyRound className="w-3.5 h-3.5" />
                    {reinitEnCours ? up.application : up.appliquerMdp}
                  </BoutonPrincipal>
                </div>
              </form>
            ) : (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setErreurReinitMembre(null);
                  setReinitEnCours(true);
                  try {
                    const res = await reinitialiserMotDePasseMembre(membreModaleMdp.id, {
                      mode: 'send_reset',
                      channel: canalReinitMembre,
                    });
                    if (!res.ok) {
                      setErreurReinitMembre(res.error || up.errEnvoiReset);
                      return;
                    }
                    fermerModaleMdpMembre();
                  } finally {
                    setReinitEnCours(false);
                  }
                }}
                className="space-y-4"
              >
                <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                  {up.infoOtpReset}
                </p>

                <div className="space-y-2">
                  <div className="font-semibold text-slate-800 dark:text-slate-200">{up.canalEnvoi}</div>
                  <label className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer">
                    <input
                      type="radio"
                      name="canal-reinit-membre"
                      value="auto"
                      checked={canalReinitMembre === 'auto'}
                      onChange={() => setCanalReinitMembre('auto')}
                      className="text-emerald-600 focus:ring-emerald-500"
                    />
                    <span>{up.canalAuto}</span>
                  </label>
                  <label className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer">
                    <input
                      type="radio"
                      name="canal-reinit-membre"
                      value="email"
                      checked={canalReinitMembre === 'email'}
                      onChange={() => setCanalReinitMembre('email')}
                      className="text-emerald-600 focus:ring-emerald-500"
                    />
                    <span>{t(up.canalEmail, { email: membreModaleMdp.email })}</span>
                  </label>
                  <label
                    className={`flex items-center gap-2 p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 ${
                      membreModaleMdp.phoneVerified ? 'cursor-pointer' : 'opacity-50 cursor-not-allowed'
                    }`}
                  >
                    <input
                      type="radio"
                      name="canal-reinit-membre"
                      value="sms"
                      disabled={!membreModaleMdp.phoneVerified}
                      checked={canalReinitMembre === 'sms'}
                      onChange={() => setCanalReinitMembre('sms')}
                      className="text-emerald-600 focus:ring-emerald-500"
                    />
                    <span>
                      {t(up.canalSms, {
                        tel: membreModaleMdp.phoneVerified
                          ? membreModaleMdp.phoneE164 || membreModaleMdp.phone || ''
                          : up.aucunNumeroVerifie,
                      })}
                    </span>
                  </label>
                </div>

                {erreurReinitMembre && (
                  <div className="p-2.5 rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300">
                    {erreurReinitMembre}
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-2">
                  <BoutonSecondaire type="button" onClick={fermerModaleMdpMembre}>
                    {up.annuler}
                  </BoutonSecondaire>
                  <BoutonPrincipal type="submit" disabled={reinitEnCours}>
                    <Send className="w-3.5 h-3.5" />
                    {reinitEnCours ? up.envoi : up.envoyerCodeReset}
                  </BoutonPrincipal>
                </div>
              </form>
            )}
          </div>
        )}
      </Modale>
    </div>
  );
}
