// ============================================================================
// MODULE 3.11 — APPLICATIONS ET INTÉGRATIONS (CONFIGURABLES & TESTABLES)
// ============================================================================

import React, { useState } from 'react';
import {
  Activity,
  CheckCircle2,
  CreditCard,
  FlaskConical,
  Globe,
  History,
  Info,
  KeyRound,
  Settings2,
  XCircle,
} from 'lucide-react';
import {
  BadgeStatut,
  BoutonPrincipal,
  BoutonSecondaire,
  Carte,
  EntetePage,
  Modale,
} from '../composants/interface/ComposantsCommuns';
import { ModaleConfigPasserelleFactures } from '../composants/ventes/ModaleConfigPasserelleFactures';
import { utiliserMagasinApplication } from '../etat/magasinApplication';
import { utiliserTraduction } from '../traductions';
import type { IntegrationExterne } from '../types/comptabilite';
import { formaterDateFr } from '../utilitaires/monnaie';

export function PageIntegrations() {
  const {
    obtenirEntrepriseActive,
    basculerIntegration,
    configurerIntegration,
    testerIntegration,
    currentUserRole,
  } = utiliserMagasinApplication();
  const peutConfigurerPasserelles =
    currentUserRole === 'Propriétaire' || currentUserRole === 'Administrateur';
  const [configPasserellesOuvert, setConfigPasserellesOuvert] = useState(false);
  const { dict, t } = utiliserTraduction();
  const ip = dict.integrationsPage;
  const company = obtenirEntrepriseActive();

  const [intgModale, setIntgModale] = useState<IntegrationExterne | null>(null);
  const [mode, setMode] = useState<'simulation' | 'api' | 'webhook'>('simulation');
  const [endpointUrl, setEndpointUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [clearSecret, setClearSecret] = useState(false);
  const [syncFrequency, setSyncFrequency] = useState<'manuel' | 'horaire' | 'quotidien' | 'temps_reel'>('manuel');
  const [sandboxMode, setSandboxMode] = useState(true);
  const [configEnCours, setConfigEnCours] = useState(false);
  const [erreurConfig, setErreurConfig] = useState<string | null>(null);
  const [testIdEnCours, setTestIdEnCours] = useState<string | null>(null);
  const [logsIdOuvert, setLogsIdOuvert] = useState<string | null>(null);

  const ouvrirConfiguration = (intg: IntegrationExterne) => {
    setIntgModale(intg);
    setMode(intg.mode || 'simulation');
    setEndpointUrl(intg.endpointUrl || '');
    setApiKey('');
    setClearSecret(false);
    setSyncFrequency(intg.syncFrequency || 'manuel');
    setSandboxMode(intg.sandboxMode !== false);
    setErreurConfig(null);
  };

  const sauvegarderConfiguration = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!intgModale) return;
    setErreurConfig(null);
    setConfigEnCours(true);
    try {
      const res = await configurerIntegration({
        integrationId: intgModale.id,
        mode,
        endpointUrl: mode === 'simulation' ? undefined : endpointUrl.trim(),
        apiKey: apiKey.trim() || undefined,
        clearSecret,
        syncFrequency,
        sandboxMode,
      });
      if (!res.ok) {
        setErreurConfig(res.error || 'Configuration invalide.');
        return;
      }
      setIntgModale(null);
    } finally {
      setConfigEnCours(false);
    }
  };

  const lancerTest = async (id: string) => {
    setTestIdEnCours(id);
    try {
      await testerIntegration(id);
    } finally {
      setTestIdEnCours(null);
    }
  };

  const labelFrequence = (f?: IntegrationExterne['syncFrequency']) => {
    if (f === 'horaire') return ip.freqHoraire;
    if (f === 'quotidien') return ip.freqQuotidien;
    if (f === 'temps_reel') return ip.freqTempsReel;
    return ip.freqManuel;
  };

  return (
    <div className="space-y-6">
      <EntetePage
        title={ip.titre}
        subtitle={ip.sousTitre}
        actions={
          peutConfigurerPasserelles ? (
            <BoutonPrincipal onClick={() => setConfigPasserellesOuvert(true)}>
              <CreditCard className="w-4 h-4" /> Passerelles factures (Stripe & PayPal)
            </BoutonPrincipal>
          ) : undefined
        }
      />

      <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 text-xs text-slate-600 dark:text-slate-300 flex items-start gap-2.5">
        <Info className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
        <p className="leading-relaxed">{ip.noteHonnete}</p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {company.integrations.map((intg) => {
          const modeCourant = intg.mode || 'simulation';
          const estSimulation = modeCourant === 'simulation';
          const logsOuverts = logsIdOuvert === intg.id;

          return (
            <Carte key={intg.id}>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-[11px] uppercase tracking-wider font-semibold text-slate-400">
                    {(ip.categories as Record<string, string>)[intg.category] ||
                      intg.category.replace('_', ' ')}
                  </div>
                  <h3 className="text-sm font-bold mt-0.5">{intg.name}</h3>
                </div>
                <BadgeStatut status={intg.status} />
              </div>

              <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border font-medium ${
                    estSimulation
                      ? 'border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300'
                      : 'border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300'
                  }`}
                >
                  {estSimulation ? <FlaskConical className="w-3 h-3" /> : <Globe className="w-3 h-3" />}
                  {modeCourant === 'api'
                    ? ip.modeApiBadge
                    : modeCourant === 'webhook'
                      ? ip.modeWebhookBadge
                      : ip.modeSimulationBadge}
                </span>
                <span className="px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300">
                  {intg.sandboxMode === false ? ip.productionBadge : ip.bacASableBadge}
                </span>
              </div>

              <p className="mt-2 text-xs text-slate-600 dark:text-slate-400">{intg.description}</p>

              <div className="mt-2.5 space-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                {intg.endpointUrl && (
                  <div className="font-mono truncate text-slate-700 dark:text-slate-300" title={intg.endpointUrl}>
                    {intg.endpointUrl}
                  </div>
                )}
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1">
                    <KeyRound className="w-3 h-3" />
                    {intg.hasSecret
                      ? `${ip.secretMasqueLabel} ${intg.apiKeyHint || '••••'}`
                      : ip.aucunSecretLabel}
                  </span>
                  <span>
                    {ip.frequenceLabel} <strong>{labelFrequence(intg.syncFrequency)}</strong>
                  </span>
                </div>
                {intg.lastSyncAt && (
                  <div className="font-mono text-slate-400">
                    {t('integrationsPage.derniereSynchro', { date: formaterDateFr(intg.lastSyncAt) })}
                  </div>
                )}
              </div>

              {intg.lastTestMessage && (
                <div
                  className={`mt-2.5 p-2 rounded-lg border text-[11px] flex items-start gap-1.5 ${
                    intg.lastTestStatus === 'erreur'
                      ? 'border-red-200 dark:border-red-900 bg-red-50/70 dark:bg-red-950/30 text-red-700 dark:text-red-300'
                      : intg.lastTestStatus === 'ok'
                        ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-200'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {intg.lastTestStatus === 'erreur' ? (
                    <XCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  ) : (
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  )}
                  <span className="line-clamp-2">{intg.lastTestMessage}</span>
                </div>
              )}

              <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <BoutonSecondaire onClick={() => ouvrirConfiguration(intg)}>
                    <Settings2 className="w-3.5 h-3.5" /> {ip.configurerBtn}
                  </BoutonSecondaire>
                  <BoutonSecondaire
                    disabled={testIdEnCours === intg.id}
                    onClick={() => void lancerTest(intg.id)}
                  >
                    <Activity className="w-3.5 h-3.5" />
                    {testIdEnCours === intg.id ? ip.testEnCours : ip.testerBtn}
                  </BoutonSecondaire>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    title={ip.journauxTitre}
                    onClick={() => setLogsIdOuvert(logsOuverts ? null : intg.id)}
                    className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-500 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <History className="w-3.5 h-3.5" />
                  </button>
                  <BoutonSecondaire onClick={() => basculerIntegration(intg.id)}>
                    {intg.status === 'connectée' ? ip.deconnecter : ip.connecter}
                  </BoutonSecondaire>
                </div>
              </div>

              {logsOuverts && (
                <div className="mt-3 pt-2.5 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                    {ip.journauxTitre}
                  </div>
                  {(intg.syncLogs || []).length === 0 ? (
                    <div className="text-[11px] text-slate-400">{ip.aucunJournal}</div>
                  ) : (
                    <ul className="space-y-1 max-h-32 overflow-y-auto text-[11px]">
                      {intg.syncLogs.slice(0, 6).map((log, idx) => (
                        <li
                          key={`${log.date}-${idx}`}
                          className="flex items-start justify-between gap-2 text-slate-600 dark:text-slate-300"
                        >
                          <span className="truncate">{log.message}</span>
                          <span className="font-mono text-[10px] text-slate-400 shrink-0">
                            {formaterDateFr(log.date)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </Carte>
          );
        })}
      </div>

      <Modale
        open={Boolean(intgModale)}
        onClose={() => setIntgModale(null)}
        title={intgModale ? t(ip.modaleTitre, { nom: intgModale.name }) : ''}
        maxWidthClass="max-w-lg"
      >
        {intgModale && (
          <form onSubmit={sauvegarderConfiguration} className="space-y-3.5 text-xs">
            <div>
              <label className="block font-semibold mb-1">{ip.modeLabel}</label>
              <select
                value={mode}
                onChange={(e) => setMode(e.target.value as 'simulation' | 'api' | 'webhook')}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="simulation">{ip.modeSimOption}</option>
                <option value="api">{ip.modeApiOption}</option>
                <option value="webhook">{ip.modeWebhookOption}</option>
              </select>
            </div>

            {mode !== 'simulation' && (
              <>
                <div>
                  <label className="block font-semibold mb-1">{ip.endpointUrlLabel}</label>
                  <input
                    type="url"
                    required
                    value={endpointUrl}
                    onChange={(e) => setEndpointUrl(e.target.value)}
                    placeholder={ip.endpointUrlPlaceholder}
                    className="w-full px-3 py-2 font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>

                <div>
                  <label className="block font-semibold mb-1">{ip.apiKeyLabel}</label>
                  <input
                    type="password"
                    autoComplete="off"
                    value={apiKey}
                    onChange={(e) => {
                      setApiKey(e.target.value);
                      if (e.target.value) setClearSecret(false);
                    }}
                    placeholder={
                      intgModale.hasSecret
                        ? `${ip.secretMasqueLabel} ${intgModale.apiKeyHint || '••••'}`
                        : ip.apiKeyPlaceholder
                    }
                    className="w-full px-3 py-2 font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                  {intgModale.hasSecret && (
                    <label className="mt-1.5 inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={clearSecret}
                        onChange={(e) => setClearSecret(e.target.checked)}
                        className="rounded border-slate-300 text-red-600 focus:ring-red-500"
                      />
                      <span>{ip.supprimerSecretLabel}</span>
                    </label>
                  )}
                </div>
              </>
            )}

            <div>
              <label className="block font-semibold mb-1">{ip.syncFrequencyLabel}</label>
              <select
                value={syncFrequency}
                onChange={(e) =>
                  setSyncFrequency(e.target.value as 'manuel' | 'horaire' | 'quotidien' | 'temps_reel')
                }
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="manuel">{ip.freqManuel}</option>
                <option value="horaire">{ip.freqHoraire}</option>
                <option value="quotidien">{ip.freqQuotidien}</option>
                <option value="temps_reel">{ip.freqTempsReel}</option>
              </select>
            </div>

            <label className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={sandboxMode}
                onChange={(e) => setSandboxMode(e.target.checked)}
                className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
              />
              <span>{ip.sandboxModeLabel}</span>
            </label>

            {erreurConfig && (
              <div
                role="alert"
                className="p-2.5 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300"
              >
                {erreurConfig}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <BoutonSecondaire type="button" onClick={() => setIntgModale(null)}>
                {ip.annuler}
              </BoutonSecondaire>
              <BoutonPrincipal type="submit" disabled={configEnCours}>
                {configEnCours ? ip.enregistrement : ip.enregistrer}
              </BoutonPrincipal>
            </div>
          </form>
        )}
      </Modale>

      <ModaleConfigPasserelleFactures
        open={configPasserellesOuvert}
        onClose={() => setConfigPasserellesOuvert(false)}
      />
    </div>
  );
}
