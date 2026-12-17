import { useEffect, useRef, useState } from 'react';
import { Loader2, MessageCircle, Send, ShieldCheck, X } from 'lucide-react';
import { clientApi } from '../../services/clientApi';
import { utiliserTraduction } from '../../traductions';

type MessageAssistant = { role: 'user' | 'assistant'; text: string };

export function AssistantPlateformeFlottant() {
  const { dict, langue } = utiliserTraduction();
  const tr = dict.accueil.assistantPublic;
  const [ouvert, setOuvert] = useState(false);
  const [question, setQuestion] = useState('');
  const [messages, setMessages] = useState<MessageAssistant[]>([]);
  const [chargement, setChargement] = useState(false);
  const [erreur, setErreur] = useState('');
  const finConversationRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    finConversationRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [messages, chargement, erreur, ouvert]);

  useEffect(() => {
    if (!ouvert) return;
    const surTouche = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOuvert(false);
    };
    window.addEventListener('keydown', surTouche);
    return () => window.removeEventListener('keydown', surTouche);
  }, [ouvert]);

  async function envoyerQuestion(texte = question) {
    const message = texte.trim();
    if (!message || chargement) return;

    const historique = messages.slice(-8);
    setMessages((precedents) => [...precedents, { role: 'user', text: message }]);
    setQuestion('');
    setErreur('');
    setChargement(true);

    const reponse = await clientApi.poserQuestionAssistantPlateforme({
      question: message,
      history: historique,
      language: langue,
    });
    setChargement(false);
    const answer = reponse.answer;
    if (!reponse.ok || !answer) {
      setErreur(reponse.status === 429 ? tr.limite : reponse.error || tr.erreur);
      return;
    }
    setMessages((precedents) => [...precedents, { role: 'assistant', text: answer }]);
  }

  return (
    <div className="fixed bottom-4 right-4 sm:bottom-5 sm:right-5 z-40 flex flex-col items-end gap-2.5">
      {ouvert && (
        <section
          aria-label={tr.titre}
          className="flex h-[min(33rem,calc(100dvh-6.5rem))] w-[min(23rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-[0_22px_50px_-18px_rgba(15,23,42,0.22)] dark:border-slate-700/80 dark:bg-slate-900 dark:shadow-[0_24px_60px_-20px_rgba(0,0,0,0.7)]"
          role="dialog"
        >
          <header className="flex items-start justify-between gap-3 border-b border-slate-200/80 bg-slate-50/95 px-4 py-3 dark:border-slate-800 dark:bg-slate-950/90">
            <div className="flex items-start gap-2.5 min-w-0">
              <span className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600 dark:bg-emerald-950/70 dark:text-emerald-400">
                <MessageCircle aria-hidden="true" className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <h2 className="font-display text-sm font-bold tracking-tight text-slate-900 dark:text-slate-100 truncate">
                  {tr.titre}
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 leading-snug">
                  {tr.sousTitre}
                </p>
              </div>
            </div>
            <button
              aria-label={tr.fermer}
              className="rounded-lg p-1.5 text-slate-500 transition-colors hover:bg-slate-200/70 hover:text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/40 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100 cursor-pointer shrink-0"
              onClick={() => setOuvert(false)}
              type="button"
            >
              <X aria-hidden="true" size={17} />
            </button>
          </header>

          <div className="flex-1 space-y-3 overflow-y-auto bg-white p-4 text-sm dark:bg-slate-900">
            <div className="rounded-xl border border-slate-200/70 bg-slate-50 p-3 text-slate-700 leading-relaxed dark:border-slate-800 dark:bg-slate-800/70 dark:text-slate-200">
              {tr.accueil}
            </div>
            {messages.map((message, index) => (
              <div
                className={`max-w-[90%] whitespace-pre-wrap rounded-xl p-3 leading-relaxed ${
                  message.role === 'user'
                    ? 'ml-auto bg-emerald-600 text-white'
                    : 'border border-slate-200/70 bg-slate-50 text-slate-700 dark:border-slate-800 dark:bg-slate-800/70 dark:text-slate-200'
                }`}
                key={`${index}-${message.role}`}
              >
                {message.text}
              </div>
            ))}
            {chargement && (
              <p
                aria-live="polite"
                className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400"
              >
                <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span>{tr.chargement}</span>
              </p>
            )}
            {erreur && (
              <p
                aria-live="assertive"
                className="rounded-lg border border-slate-200 bg-slate-100 px-3 py-2 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                {erreur}
              </p>
            )}
            <div ref={finConversationRef} />
          </div>

          <div className="border-t border-slate-200/80 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/60">
            {messages.length === 0 && (
              <div className="mb-2.5 flex flex-wrap gap-1.5">
                {tr.suggestions.map((suggestion) => (
                  <button
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-left text-xs font-medium text-slate-700 transition-colors hover:border-emerald-500 hover:text-emerald-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-emerald-500 dark:hover:text-emerald-300 cursor-pointer"
                    key={suggestion}
                    onClick={() => void envoyerQuestion(suggestion)}
                    type="button"
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            )}
            <div className="flex gap-2">
              <textarea
                aria-label={tr.placeholder}
                className="max-h-24 min-h-10 flex-1 resize-none rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 outline-none transition-colors focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500"
                maxLength={1200}
                onChange={(event) => setQuestion(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault();
                    void envoyerQuestion();
                  }
                }}
                placeholder={tr.placeholder}
                value={question}
              />
              <button
                aria-label={tr.envoyer}
                className="self-end rounded-lg bg-emerald-600 p-2.5 text-white transition-colors hover:bg-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-500/40 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
                disabled={!question.trim() || chargement}
                onClick={() => void envoyerQuestion()}
                type="button"
              >
                <Send aria-hidden="true" size={17} />
              </button>
            </div>
            <p className="mt-2 flex items-start gap-1.5 text-[11px] leading-4 text-slate-500 dark:text-slate-400">
              <ShieldCheck
                aria-hidden="true"
                className="mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-400"
                size={13}
              />
              <span>{tr.confidentialite}</span>
            </p>
          </div>
        </section>
      )}

      <button
        aria-expanded={ouvert}
        aria-label={ouvert ? tr.fermer : tr.bouton}
        className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-sm font-semibold transition-colors focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:ring-offset-2 dark:focus:ring-offset-slate-950 cursor-pointer ${
          ouvert
            ? 'border border-slate-200 bg-white text-slate-700 shadow-[0_8px_20px_-8px_rgba(15,23,42,0.18)] hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800'
            : 'border border-emerald-700/15 bg-emerald-600 text-white shadow-[0_10px_24px_-8px_rgba(5,150,105,0.45)] hover:bg-emerald-700'
        }`}
        onClick={() => setOuvert((valeur) => !valeur)}
        type="button"
      >
        {ouvert ? <X aria-hidden="true" size={17} /> : <MessageCircle aria-hidden="true" size={17} />}
        <span>{ouvert ? tr.fermer : tr.bouton}</span>
      </button>
    </div>
  );
}
