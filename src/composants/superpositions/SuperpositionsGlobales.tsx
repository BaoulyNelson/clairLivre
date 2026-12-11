// ============================================================================
// SUPERPOSITIONS GLOBALES — RECHERCHE CTRL+K, ASSISTANT IA GEMINI, FORAGE COMPTE,
// PORTAIL FACTURE CLIENT PUBLIC & ASSISTANT DE CONFIGURATION
// ============================================================================

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Building2,
  CheckCircle2,
  CreditCard,
  FileText,
  Loader2,
  RotateCcw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Users,
  X,
} from 'lucide-react';
import { obtenirPackPays } from '../../configuration/packsPays';
import { utiliserMagasinApplication } from '../../etat/magasinApplication';
import { identifiantSuivantMoteur } from '../../moteur/moteurComptable';
import { clientApi } from '../../services/clientApi';
import { utiliserTraduction } from '../../traductions';
import type { RouteApplication } from '../../types/comptabilite';
import { dateDuJourDansFuseau, formaterDateFr, formaterMontant } from '../../utilitaires/monnaie';
import { peutAccederRoute } from '../../utilitaires/permissionsRoutes';
import {
  BadgeStatut,
  BoutonPrincipal,
  BoutonSecondaire,
  Modale,
} from '../interface/ComposantsCommuns';

export function SuperpositionsGlobales() {
  return (
    <>
      <ModalePaletteCommandes />
      <TiroirAssistantIntelligent />
      <TiroirDetailCompte />
      <ModalePortailFacturePublique />
      <ModaleChecklistDemarrage />
    </>
  );
}

// ----------------------------------------------------------------------------
// 1. PALETTE DE COMMANDES GLOBALE (CTRL+K)
// ----------------------------------------------------------------------------
function ModalePaletteCommandes() {
  const { dict, t } = utiliserTraduction();
  const {
    searchOpen,
    definirRechercheOuverte,
    obtenirEntrepriseActive,
    definirRoute,
    definirCompteDetailId,
    definirModaleRapide,
    definirJetonFacturePublique,
    currentUserRole,
    isSuperuser,
  } = utiliserMagasinApplication();
  const [requete, setRequete] = useState('');
  const entreprise = obtenirEntrepriseActive();
  const pack = obtenirPackPays(entreprise.settings.countryPackCode || entreprise.settings.countryCode);
  const taxLabel = entreprise.settings.indirectTaxLabel || pack.indirectTaxName;

  const resultats = useMemo(() => {
    const terme = requete.trim().toLowerCase();
    const elements: { group: string; title: string; subtitle: string; onSelect: () => void }[] = [];

    const raccourcisNav: [string, string, RouteApplication][] = [
      [dict.superpositions.recherche.nav.tableauTitre, dict.superpositions.recherche.nav.tableauDesc, 'tableau-de-bord'],
      [dict.superpositions.recherche.nav.banqueTitre, dict.superpositions.recherche.nav.banqueDesc, 'banque'],
      [dict.superpositions.recherche.nav.ventesTitre, dict.superpositions.recherche.nav.ventesDesc, 'ventes'],
      [dict.superpositions.recherche.nav.depensesTitre, dict.superpositions.recherche.nav.depensesDesc, 'depenses'],
      [dict.superpositions.recherche.nav.comptaTitre, dict.superpositions.recherche.nav.comptaDesc, 'comptabilite'],
      [
        t('superpositions.recherche.nav.taxesTitre', undefined, { taxLabel }),
        t('superpositions.recherche.nav.taxesDesc', undefined, { taxLabel }),
        'taxes',
      ],
      [dict.superpositions.recherche.nav.rapportsTitre, dict.superpositions.recherche.nav.rapportsDesc, 'rapports'],
      [dict.superpositions.recherche.nav.paieTitre, dict.superpositions.recherche.nav.paieDesc, 'paie'],
      [dict.superpositions.recherche.nav.projetsTitre, dict.superpositions.recherche.nav.projetsDesc, 'projets'],
      [dict.superpositions.recherche.nav.profilTitre, dict.superpositions.recherche.nav.profilDesc, 'profil'],
      [dict.superpositions.recherche.nav.parametresTitre, dict.superpositions.recherche.nav.parametresDesc, 'parametres'],
    ];

    raccourcisNav.forEach(([titre, sousTitre, route]) => {
      if (!peutAccederRoute(currentUserRole, route, isSuperuser)) return;
      if (!terme || titre.toLowerCase().includes(terme) || sousTitre.toLowerCase().includes(terme)) {
        elements.push({
          group: dict.superpositions.recherche.groupeNav,
          title: titre,
          subtitle: sousTitre,
          onSelect: () => definirRoute(route),
        });
      }
    });

    if (terme.length >= 1) {
      entreprise.customers
        .filter((c) => c.name.toLowerCase().includes(terme) || c.code.toLowerCase().includes(terme))
        .slice(0, 5)
        .forEach((c) => {
          elements.push({
            group: dict.superpositions.recherche.groupeClients,
            title: c.name,
            subtitle: `${c.code} · ${c.city} · ${c.currency}`,
            onSelect: () => definirRoute('ventes', 'clients'),
          });
        });

      entreprise.vendors
        .filter((v) => v.name.toLowerCase().includes(terme) || v.code.toLowerCase().includes(terme))
        .slice(0, 4)
        .forEach((v) => {
          elements.push({
            group: dict.superpositions.recherche.groupeFournisseurs,
            title: v.name,
            subtitle: `${v.code} · ${v.city}`,
            onSelect: () => definirRoute('depenses', 'fournisseurs'),
          });
        });

      entreprise.salesDocuments
        .filter((d) => d.number.toLowerCase().includes(terme))
        .slice(0, 5)
        .forEach((d) => {
          elements.push({
            group: dict.superpositions.recherche.groupeFactures,
            title: d.number,
            subtitle: `${formaterDateFr(d.date)} · ${formaterMontant(d.totalCents, d.currency)}`,
            onSelect: () => definirJetonFacturePublique(d.shareToken),
          });
        });

      entreprise.accounts
        .filter((a) => a.code.includes(terme) || a.name.toLowerCase().includes(terme))
        .slice(0, 5)
        .forEach((a) => {
          elements.push({
            group: dict.superpositions.recherche.groupePlan,
            title: `${a.code} — ${a.name}`,
            subtitle: t('superpositions.recherche.naturePrefix', undefined, { nature: a.nature }),
            onSelect: () => definirCompteDetailId(a.id),
          });
        });
    }

    return elements.slice(0, 14);
  }, [requete, entreprise, taxLabel, currentUserRole, isSuperuser, definirRoute, definirJetonFacturePublique, definirCompteDetailId, dict, t]);

  if (!searchOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-start justify-center pt-16 px-4">
      <div className="w-full max-w-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-2xl overflow-hidden">
        <div className="flex items-center gap-3 px-4 py-3 border-b border-slate-200 dark:border-slate-800">
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            type="text"
            autoFocus
            value={requete}
            onChange={(e) => setRequete(e.target.value)}
            placeholder={dict.superpositions.recherche.placeholder}
            className="flex-1 text-sm bg-transparent focus:outline-none"
          />
          <button
            type="button"
            onClick={() => definirRechercheOuverte(false)}
            className="p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-96 overflow-y-auto p-2 space-y-1">
          <div className="px-2 py-1 flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => {
                definirRechercheOuverte(false);
                definirModaleRapide('invoice');
              }}
              className="px-2.5 py-1 text-xs font-semibold rounded bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 cursor-pointer"
            >
              {dict.superpositions.recherche.nouvelleFacture}
            </button>
            <button
              type="button"
              onClick={() => {
                definirRechercheOuverte(false);
                definirModaleRapide('expense');
              }}
              className="px-2.5 py-1 text-xs font-semibold rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              {dict.superpositions.recherche.nouvelleDepense}
            </button>
            <button
              type="button"
              onClick={() => {
                definirRechercheOuverte(false);
                definirModaleRapide('journal');
              }}
              className="px-2.5 py-1 text-xs font-semibold rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              {dict.superpositions.recherche.ecritureManuelle}
            </button>
          </div>

          {resultats.map((r, i) => (
            <button
              key={i}
              type="button"
              onClick={() => {
                definirRechercheOuverte(false);
                setRequete('');
                r.onSelect();
              }}
              className="w-full text-left px-3 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-between gap-3 cursor-pointer"
            >
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">{r.title}</div>
                <div className="text-[11px] text-slate-500 truncate">{r.group} · {r.subtitle}</div>
              </div>
              <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

// ----------------------------------------------------------------------------
// 2. ASSISTANT FINANCIER IA (CONNECTÉ AU SERVEUR GEMINI & DONNÉES VÉRIFIÉES)
// ----------------------------------------------------------------------------
interface MessageChatAssistant {
  role: 'user' | 'assistant';
  text: string;
  isError?: boolean;
  retryQuestion?: string;
}

function rendreLigneAvecGras(ligne: string): React.ReactNode {
  const morceaux = ligne.split(/(\*\*[^*]+\*\*)/g);
  return morceaux.map((part, index) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={index} className="font-semibold">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <React.Fragment key={index}>{part}</React.Fragment>;
  });
}

function TiroirAssistantIntelligent() {
  const { dict, langue, t } = utiliserTraduction();
  const { assistantOpen, definirAssistantOuvert, obtenirEntrepriseActive, currentUserRole } =
    utiliserMagasinApplication();
  const entreprise = obtenirEntrepriseActive();
  const companyId = entreprise.settings.id;
  const companyName = entreprise.settings.name;
  const roleTraduit = (dict.roles as Record<string, string>)[currentUserRole] || currentUserRole;
  const msgBienvenue: MessageChatAssistant = useMemo(
    () => ({
      role: 'assistant',
      text: t('superpositions.assistant.bienvenue', undefined, {
        entreprise: companyName,
        role: roleTraduit,
      }),
    }),
    [companyName, roleTraduit, t]
  );

  const [question, setQuestion] = useState('');
  const [chargement, setChargement] = useState(false);
  const [conversations, setConversations] = useState<Record<string, MessageChatAssistant[]>>({});
  const finListeRef = useRef<HTMLDivElement | null>(null);

  const messages = useMemo(
    () => conversations[companyId] ?? [msgBienvenue],
    [conversations, companyId, msgBienvenue]
  );

  useEffect(() => {
    if (assistantOpen) {
      finListeRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [assistantOpen, messages.length, chargement]);

  if (!assistantOpen) return null;

  const reinitialiserConversation = () => {
    if (chargement) return;
    setConversations((prev) => ({
      ...prev,
      [companyId]: [msgBienvenue],
    }));
  };

  const repondreQuestion = async (texteBrut: string) => {
    const texteQuestion = texteBrut.trim();
    if (!texteQuestion || chargement) return;

    const historiqueEnvoye = messages
      .filter((m, idx) => idx > 0 && !m.isError)
      .slice(-14)
      .map((m) => ({ role: m.role, text: m.text }));

    setConversations((prev) => {
      const base = prev[companyId] ?? [msgBienvenue];
      return {
        ...prev,
        [companyId]: [...base, { role: 'user', text: texteQuestion }],
      };
    });
    setChargement(true);

    try {
      let delaiInterrompu = false;
      const delai = new Promise<{ ok: false; status: 408; error: string }>((resolve) => {
        window.setTimeout(() => {
          delaiInterrompu = true;
          resolve({
            ok: false,
            status: 408,
            error: "Le serveur met trop longtemps à répondre. Vérifiez votre connexion puis réessayez.",
          });
        }, 35_000);
      });
      const res = await Promise.race([
        clientApi.poserQuestionAssistant({
          question: texteQuestion,
          history: historiqueEnvoye,
          companyId,
          language: langue,
        }),
        delai,
      ]);

      setConversations((prev) => {
        const base = prev[companyId] ?? [msgBienvenue];
        if (!res.ok || !res.answer) {
          const erreur: string =
            delaiInterrompu && res.status === 408
              ? (res.error || "Le serveur met trop longtemps à répondre.")
              : res.status === 401
                ? 'Votre session a expiré. Reconnectez-vous puis relancez la question.'
                : res.status === 403
                  ? "Vous n’avez pas les permissions nécessaires pour interroger cet assistant."
                  : res.status === 503
                    ? 'Le service IA Gemini n’est pas configuré ou temporairement indisponible.'
                    : res.error || dict.superpositions.assistant.erreurJoindre;
          return {
            ...prev,
            [companyId]: [
              ...base,
              {
                role: 'assistant',
                text: erreur,
                isError: true,
                retryQuestion: texteQuestion,
              },
            ],
          };
        }
        return {
          ...prev,
          [companyId]: [...base, { role: 'assistant', text: res.answer }],
        };
      });
    } finally {
      setChargement(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/50 flex justify-end">
      <div className="w-full max-w-md bg-white dark:bg-slate-900 h-full border-l border-slate-200 dark:border-slate-800 flex flex-col">
        <div className="px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Sparkles className="w-4 h-4 text-emerald-600 shrink-0" />
            <div className="min-w-0">
              <div className="text-sm font-bold truncate">{dict.superpositions.assistant.titre}</div>
              <div className="text-[11px] text-slate-500 flex items-center gap-1 truncate">
                <ShieldCheck className="w-3 h-3 text-emerald-600 shrink-0" />
                <span className="truncate">
                  {companyName} · {roleTraduit}
                </span>
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={reinitialiserConversation}
              disabled={chargement}
              title={dict.superpositions.assistant.nouvelleConvTitre}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-40"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => definirAssistantOuvert(false)}
              className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              aria-label={dict.superpositions.assistant.fermerAria}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap gap-1.5 bg-slate-50 dark:bg-slate-950/50">
          {dict.superpositions.assistant.presets.map((preset) => (
            <button
              key={preset}
              type="button"
              disabled={chargement}
              onClick={() => void repondreQuestion(preset)}
              className="px-2.5 py-1 text-[11px] font-medium rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-emerald-500 cursor-pointer disabled:opacity-50"
            >
              {preset}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {messages.map((m, idx) => (
            <div
              key={idx}
              className={`p-3 rounded-lg text-xs leading-relaxed space-y-1.5 ${
                m.role === 'user'
                  ? 'bg-emerald-600 text-white ml-8'
                  : m.isError
                    ? 'bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 mr-4'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100 mr-4'
              }`}
            >
              {m.text.split('\n').map((ligne, lIdx) => (
                <div key={lIdx} className={ligne.trim() === '' ? 'h-1.5' : ''}>
                  {rendreLigneAvecGras(ligne)}
                </div>
              ))}
              {m.isError && m.retryQuestion && (
                <div className="pt-1">
                  <button
                    type="button"
                    disabled={chargement}
                    onClick={() => void repondreQuestion(m.retryQuestion!)}
                    className="text-[11px] font-semibold underline hover:no-underline cursor-pointer"
                  >
                    {dict.superpositions.assistant.reessayer}
                  </button>
                </div>
              )}
            </div>
          ))}
          {chargement && (
            <div className="p-3 rounded-lg text-xs bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 mr-4 flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-600 shrink-0" />
              <span>{dict.superpositions.assistant.chargement}</span>
            </div>
          )}
          <div ref={finListeRef} />
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!question.trim() || chargement) return;
            const q = question.trim();
            setQuestion('');
            void repondreQuestion(q);
          }}
          className="p-3 border-t border-slate-200 dark:border-slate-800 flex gap-2"
        >
          <input
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            disabled={chargement}
            maxLength={2000}
            placeholder={dict.superpositions.assistant.placeholder}
            className="flex-1 px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:opacity-60"
          />
          <BoutonPrincipal type="submit" disabled={chargement || !question.trim()}>
            {chargement ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
          </BoutonPrincipal>
        </form>
      </div>
    </div>
  );
}

// ----------------------------------------------------------------------------
// 3. TIROIR DE FORAGE (DRILL-DOWN) SUR UN COMPTE COMPTABLE
// ----------------------------------------------------------------------------
function TiroirDetailCompte() {
  const { dict, t } = utiliserTraduction();
  const { drillDownAccountId, definirCompteDetailId, obtenirEntrepriseActive } = utiliserMagasinApplication();
  const entreprise = obtenirEntrepriseActive();
  const baseCurrency = entreprise.settings.primaryCurrency || 'USD';

  if (!drillDownAccountId) return null;
  const compte = entreprise.accounts.find((a) => a.id === drillDownAccountId);
  if (!compte) return null;

  const lignes = entreprise.journalEntries
    .flatMap((je) =>
      je.lines
        .filter((l) => l.accountId === compte.id)
        .map((l) => ({
          id: l.id,
          date: je.date,
          entryNumber: je.entryNumber,
          reference: je.reference,
          description: l.description || je.memo,
          debitCents: l.debitCents,
          creditCents: l.creditCents,
          status: je.status,
        }))
    )
    .sort((a, b) => b.date.localeCompare(a.date));

  const totalDebit = lignes.reduce((s, l) => s + l.debitCents, 0);
  const totalCredit = lignes.reduce((s, l) => s + l.creditCents, 0);
  const soldeNet = compte.normalBalance === 'debit' ? totalDebit - totalCredit : totalCredit - totalDebit;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/50 flex justify-end">
      <div className="w-full max-w-2xl bg-white dark:bg-slate-900 h-full border-l border-slate-200 dark:border-slate-800 flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            <div className="text-xs font-mono text-emerald-600 dark:text-emerald-400">
              {t('superpositions.forageCompte.registreCompte', undefined, { code: compte.code })}
            </div>
            <h3 className="text-base font-bold">{compte.name}</h3>
          </div>
          <button
            type="button"
            onClick={() => definirCompteDetailId(null)}
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-xs">
          <div className="min-w-0">
            <div className="text-slate-500 truncate">{dict.superpositions.forageCompte.totalDebits}</div>
            <div className="font-mono font-bold tabular-nums mt-0.5 break-words">{formaterMontant(totalDebit, baseCurrency)}</div>
          </div>
          <div className="min-w-0">
            <div className="text-slate-500 truncate">{dict.superpositions.forageCompte.totalCredits}</div>
            <div className="font-mono font-bold tabular-nums mt-0.5 break-words">{formaterMontant(totalCredit, baseCurrency)}</div>
          </div>
          <div className="min-w-0">
            <div className="text-slate-500 truncate">{dict.superpositions.forageCompte.soldeNet}</div>
            <div className="font-mono font-bold tabular-nums text-emerald-600 dark:text-emerald-400 mt-0.5 break-words">
              {formaterMontant(soldeNet, baseCurrency)}
            </div>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4">
          {lignes.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-500 dark:text-slate-400">
              {dict.superpositions.forageCompte.aucunMouvement}
            </div>
          ) : (
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2 text-left">{dict.superpositions.forageCompte.colDate}</th>
                  <th className="py-2 text-left">{dict.superpositions.forageCompte.colPiece}</th>
                  <th className="py-2 text-right">{dict.superpositions.forageCompte.colDebit}</th>
                  <th className="py-2 text-right">{dict.superpositions.forageCompte.colCredit}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {lignes.slice(0, 120).map((l) => (
                  <tr key={l.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                    <td className="py-2 whitespace-nowrap font-mono">{formaterDateFr(l.date)}</td>
                    <td className="py-2 pr-2">
                      <div className="font-medium text-slate-800 dark:text-slate-200">{l.description}</div>
                      <div className="text-[11px] text-slate-400 font-mono">
                        {l.entryNumber} · {l.reference}
                      </div>
                    </td>
                    <td className="py-2 text-right font-mono tabular-nums">
                      {l.debitCents > 0 ? formaterMontant(l.debitCents, baseCurrency, false) : '—'}
                    </td>
                    <td className="py-2 text-right font-mono tabular-nums">
                      {l.creditCents > 0 ? formaterMontant(l.creditCents, baseCurrency, false) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}

// ----------------------------------------------------------------------------
// 4. PORTAIL PUBLIC SIMULÉ DE FACTURE PARTAGEABLE (PAIEMENT EN LIGNE SIMULÉ)
// ----------------------------------------------------------------------------
function ModalePortailFacturePublique() {
  const { dict, t } = utiliserTraduction();
  const {
    publicInvoiceToken,
    definirJetonFacturePublique,
    obtenirEntrepriseActive,
    enregistrerEncaissementClient,
    afficherNotification,
  } = utiliserMagasinApplication();
  const entreprise = obtenirEntrepriseActive();
  const pack = obtenirPackPays(entreprise.settings.countryPackCode || entreprise.settings.countryCode);
  const [modePaiement, setModePaiement] = useState<'mobile_money' | 'carte' | 'virement'>('mobile_money');

  if (!publicInvoiceToken) return null;
  const doc = entreprise.salesDocuments.find((d) => d.shareToken === publicInvoiceToken);
  if (!doc) return null;
  const client = entreprise.customers.find((c) => c.id === doc.customerId);
  const soldeOuvert = Math.max(0, doc.totalCents - (doc.withholdingCents || 0) - doc.paidCents);
  const bankLabel = entreprise.bankAccounts[0]?.bankName || pack.defaultBankName;

  const gererPaiementEnLigneSimule = async () => {
    if (soldeOuvert <= 0) return;
    const compteBancaire = entreprise.bankAccounts.find((b) => b.currency === doc.currency) || entreprise.bankAccounts[0];
    if (!compteBancaire) {
      afficherNotification({
        title: dict.modalesTx.encaissement.aucunCompteTresorerieConfigure,
        variant: 'erreur',
      });
      return;
    }
    const resultat = await enregistrerEncaissementClient({
      id: identifiantSuivantMoteur('cpay'),
      number: `WEB-${Date.now().toString().slice(-5)}`,
      customerId: doc.customerId,
      date: dateDuJourDansFuseau(entreprise.settings.timezone),
      bankAccountId: compteBancaire.id,
      method: modePaiement,
      currency: doc.currency,
      exchangeRate: doc.exchangeRate || 1,
      amountCents: soldeOuvert,
      allocations: [{ documentId: doc.id, documentNumber: doc.number, amountCents: soldeOuvert }],
      reference: `LIEN-${modePaiement.toUpperCase()}`,
      notes: dict.superpositions.portailFacture.notesPaiementSimule,
      createdAt: new Date().toISOString(),
    });
    if (resultat.ok) definirJetonFacturePublique(null);
  };

  return (
    <Modale
      open={Boolean(publicInvoiceToken)}
      onClose={() => definirJetonFacturePublique(null)}
      title={t('superpositions.portailFacture.titre', undefined, { numero: doc.number })}
      subtitle={dict.superpositions.portailFacture.sousTitre}
      maxWidthClass="max-w-3xl"
    >
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4 p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
          <div>
            <div className="text-xs text-slate-500">{dict.superpositions.portailFacture.emetteur}</div>
            <div className="font-bold text-sm">{entreprise.settings.name}</div>
            <div className="text-xs text-slate-500">{entreprise.settings.address}</div>
          </div>
          <div className="text-right">
            <BadgeStatut status={doc.status} />
            <div className="mt-1 text-lg font-bold font-mono tabular-nums">
              {formaterMontant(soldeOuvert, doc.currency)}
            </div>
            <div className="text-[11px] text-slate-500">{dict.superpositions.portailFacture.soldeRestantDu}</div>
          </div>
        </div>

        <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-3">
          <div className="flex justify-between text-xs">
            <span className="text-slate-500">
              {dict.superpositions.portailFacture.clientLabel}{' '}
              <strong className="text-slate-900 dark:text-slate-100">{client?.name}</strong>
            </span>
            <span className="text-slate-500">
              {dict.superpositions.portailFacture.echeanceLabel}{' '}
              <strong className="font-mono">{formaterDateFr(doc.dueDate)}</strong>
            </span>
          </div>
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <th className="py-2 text-left">{dict.superpositions.portailFacture.colDesignation}</th>
                <th className="py-2 text-right">{dict.superpositions.portailFacture.colQte}</th>
                <th className="py-2 text-right">{dict.superpositions.portailFacture.colPu}</th>
                <th className="py-2 text-right">{dict.superpositions.portailFacture.colTotalTtc}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {doc.lines.map((l) => (
                <tr key={l.id}>
                  <td className="py-2">{l.description}</td>
                  <td className="py-2 text-right font-mono">{l.quantity}</td>
                  <td className="py-2 text-right font-mono">{formaterMontant(l.unitPriceCents, doc.currency, false)}</td>
                  <td className="py-2 text-right font-mono">{formaterMontant(l.totalCents, doc.currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {soldeOuvert > 0 && doc.type === 'facture' ? (
          <div className="p-4 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50/60 dark:bg-emerald-950/30 space-y-3">
            <div className="text-xs font-semibold text-emerald-800 dark:text-emerald-300">
              {dict.superpositions.portailFacture.reglerEnLigne}
            </div>
            <div className="flex flex-wrap gap-2">
              {(
                [
                  ['mobile_money', pack.mobileMoneyLabel],
                  ['carte', dict.superpositions.portailFacture.carteBancaire],
                  ['virement', t('superpositions.portailFacture.virement', undefined, { banque: bankLabel })],
                ] as const
              ).map(([m, libelle]) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setModePaiement(m)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer ${
                    modePaiement === m
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  {libelle}
                </button>
              ))}
            </div>
            <div className="flex items-center justify-between pt-1">
              <span className="text-xs text-slate-600 dark:text-slate-400">
                {dict.superpositions.portailFacture.aucunPrelevement}
              </span>
              <BoutonPrincipal
                onClick={gererPaiementEnLigneSimule}
                disabled={entreprise.bankAccounts.length === 0}
              >
                <CreditCard className="w-4 h-4" />
                {t('superpositions.portailFacture.payerMontant', undefined, {
                  montant: formaterMontant(soldeOuvert, doc.currency),
                })}
              </BoutonPrincipal>
            </div>
            {entreprise.bankAccounts.length === 0 && (
              <p className="text-xs text-amber-700 dark:text-amber-300">
                {dict.modalesTx.encaissement.aucunCompteTresorerieConfigure}
              </p>
            )}
          </div>
        ) : (
          <div className="flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-400 font-semibold">
            <CheckCircle2 className="w-4 h-4" />
            {dict.superpositions.portailFacture.dejaSolde}
          </div>
        )}
      </div>
    </Modale>
  );
}

// ----------------------------------------------------------------------------
// 5. ASSISTANT DE CONFIGURATION / LISTE PREMIERS PAS
// ----------------------------------------------------------------------------
function ModaleChecklistDemarrage() {
  const { dict, t } = utiliserTraduction();
  const { onboardingOpen, definirDemarrageOuvert, obtenirEntrepriseActive, definirRoute, definirModaleRapide } = utiliserMagasinApplication();
  const entreprise = obtenirEntrepriseActive();

  if (!onboardingOpen) return null;
  const pack = obtenirPackPays(entreprise.settings.countryPackCode || entreprise.settings.countryCode);
  const taxIdLabel = entreprise.settings.taxIdLabel || pack.taxIdLabel;
  const taxLabel = entreprise.settings.indirectTaxLabel || pack.indirectTaxName;
  const primaryCurrency = entreprise.settings.primaryCurrency || 'USD';
  const etapes = entreprise.settings.onboardingSteps;
  const elements = [
    {
      key: 'identity',
      done: etapes.identity,
      title: dict.superpositions.demarrage.etape1Titre,
      desc: t('superpositions.demarrage.etape1Desc', undefined, {
        taxIdLabel,
        currency: primaryCurrency,
        exercice: entreprise.settings.fiscalYearLabel,
      }),
      action: () => definirRoute('parametres'),
    },
    {
      key: 'taxes',
      done: etapes.taxes,
      title: t('superpositions.demarrage.etape2Titre', undefined, { taxLabel }),
      desc: dict.superpositions.demarrage.etape2Desc,
      action: () => definirRoute('taxes'),
    },
    {
      key: 'bank',
      done: etapes.bank,
      title: dict.superpositions.demarrage.etape3Titre,
      desc: t('superpositions.demarrage.etape3Desc', undefined, { bankName: pack.defaultBankName }),
      action: () => definirRoute('banque'),
    },
    {
      key: 'firstInvoice',
      done: etapes.firstInvoice,
      title: dict.superpositions.demarrage.etape4Titre,
      desc: dict.superpositions.demarrage.etape4Desc,
      action: () => definirModaleRapide('invoice'),
    },
    {
      key: 'firstExpense',
      done: etapes.firstExpense,
      title: dict.superpositions.demarrage.etape5Titre,
      desc: dict.superpositions.demarrage.etape5Desc,
      action: () => definirModaleRapide('expense'),
    },
  ];

  const completees = elements.filter((i) => i.done).length;

  return (
    <Modale
      open={onboardingOpen}
      onClose={() => definirDemarrageOuvert(false)}
      title={dict.superpositions.demarrage.titre}
      subtitle={t('superpositions.demarrage.sousTitre', undefined, {
        completees,
        total: elements.length,
        entreprise: entreprise.settings.name,
      })}
      maxWidthClass="max-w-xl"
    >
      <div className="space-y-3">
        {elements.map((it) => (
          <div
            key={it.key}
            className="flex items-center justify-between gap-3 p-3 rounded-lg border border-slate-200 dark:border-slate-800"
          >
            <div className="flex items-start gap-3">
              {it.done ? (
                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
              )}
              <div>
                <div className="text-sm font-semibold">{it.title}</div>
                <div className="text-xs text-slate-500">{it.desc}</div>
              </div>
            </div>
            <BoutonSecondaire
              onClick={() => {
                definirDemarrageOuvert(false);
                it.action();
              }}
            >
              {dict.superpositions.demarrage.ouvrir}
            </BoutonSecondaire>
          </div>
        ))}
        <div className="flex justify-end pt-2">
          <BoutonPrincipal onClick={() => definirDemarrageOuvert(false)}>{dict.superpositions.demarrage.fermer}</BoutonPrincipal>
        </div>
      </div>
    </Modale>
  );
}

export { Building2, FileText, TrendingUp, Users };
