// ============================================================================
// MODULE 3.16 — CENTRE D'AIDE & GLOSSAIRE COMPTABLE
// ============================================================================

import React from 'react';
import { HelpCircle } from 'lucide-react';
import { Carte, EntetePage } from '../composants/interface/ComposantsCommuns';
import { obtenirPackPays } from '../configuration/packsPays';
import {
  AVERTISSEMENT_FISCAL_GLOBAL,
  VERSION_REGLES_FISCALES_HT,
} from '../configuration/regles_fiscales_ht';
import { utiliserMagasinApplication } from '../etat/magasinApplication';
import { utiliserTraduction } from '../traductions';

export function PageAide() {
  const { obtenirEntrepriseActive } = utiliserMagasinApplication();
  const { dict, t } = utiliserTraduction();
  const ap = dict.aidePage;
  const entreprise = obtenirEntrepriseActive();
  const pack = obtenirPackPays(
    entreprise?.settings?.countryPackCode || entreprise?.settings?.countryCode
  );
  const taxLabel = entreprise?.settings?.indirectTaxLabel || pack.indirectTaxName;
  const taxAuthority = entreprise?.settings?.taxAuthorityName || pack.taxAuthorityName;

  const glossary = [
    [ap.g1Term, ap.g1Def],
    [ap.g2Term, ap.g2Def],
    [t('aidePage.g3Term', { tax: taxLabel }), t('aidePage.g3Def', { authority: taxAuthority })],
    [ap.g4Term, ap.g4Def],
    [ap.g5Term, ap.g5Def],
    [ap.g6Term, ap.g6Def],
    [ap.g7Term, ap.g7Def],
  ];

  const shortcuts = [
    [ap.s1Key, ap.s1Desc],
    [ap.s2Key, ap.s2Desc],
    [ap.s3Key, ap.s3Desc],
    [ap.s4Key, ap.s4Desc],
  ];

  return (
    <div className="space-y-6">
      <EntetePage
        title={ap.titre}
        subtitle={ap.sousTitre}
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <Carte className="lg:col-span-7" title={ap.glossaireTitre}>
          <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
            {glossary.map(([term, def]) => (
              <div key={term} className="py-3">
                <div className="font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                  <HelpCircle className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  {term}
                </div>
                <p className="mt-1 text-slate-600 dark:text-slate-400 leading-relaxed">{def}</p>
              </div>
            ))}
          </div>
        </Carte>

        <div className="lg:col-span-5 space-y-4">
          <Carte title={ap.raccourcisTitre}>
            <div className="space-y-2.5 text-xs">
              {shortcuts.map(([key, desc]) => (
                <div
                  key={key}
                  className="flex items-center justify-between gap-2 py-1.5 border-b border-slate-100 dark:border-slate-800 last:border-0"
                >
                  <span className="text-slate-600 dark:text-slate-300">{desc}</span>
                  <kbd className="px-2 py-0.5 font-mono text-[11px] bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded shrink-0">
                    {key}
                  </kbd>
                </div>
              ))}
            </div>
          </Carte>

          <Carte title={ap.parcoursTitre}>
            <ol className="space-y-2 text-xs text-slate-600 dark:text-slate-400 list-decimal pl-4">
              <li>
                {ap.p1Pre}
                <strong>{ap.p1Strong}</strong>
                {ap.p1Post}
              </li>
              <li>{ap.p2}</li>
              <li>
                {ap.p3Pre}
                <strong>{ap.p3Strong}</strong>
                {ap.p3Post}
              </li>
              <li>
                {ap.p4Pre}
                <strong>{ap.p4Strong1}</strong>
                {ap.p4Mid}
                <strong>{ap.p4Strong2}</strong>
                {ap.p4Post}
              </li>
              <li>
                {ap.p5Pre}
                <strong>{ap.p5Strong}</strong>
                {t('aidePage.p5Post', { tax: taxLabel })}
              </li>
              <li>
                {ap.p6Pre}
                <strong>{ap.p6Strong1}</strong>
                {ap.p6Mid}
                <strong>{ap.p6Strong2}</strong>
                {ap.p6Post}
              </li>
            </ol>
          </Carte>

          <Carte title={ap.conformiteTitre}>
            <div className="space-y-2.5 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              <p>
                <strong>{ap.integriteLabel}</strong> {ap.integritePre}
                <strong>{ap.integriteStrong}</strong>
                {ap.integritePost}
              </p>
              <p>
                <strong>{ap.sauvegardesLabel}</strong> {ap.sauvegardesTexte}
              </p>
              <p>
                <strong>{t('aidePage.baremesLabel', { pack: pack.label })}</strong>{' '}
                {pack.code === 'HT_PCGH'
                  ? `${VERSION_REGLES_FISCALES_HT} — ${AVERTISSEMENT_FISCAL_GLOBAL}`
                  : pack.payrollRules.taxAuthorityNote}
              </p>
            </div>
          </Carte>
        </div>
      </div>
    </div>
  );
}
