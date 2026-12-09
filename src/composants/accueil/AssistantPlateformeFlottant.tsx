import { useEffect, useRef, useState } from 'react';
import { MessageCircle, Send, ShieldCheck, X } from 'lucide-react';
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
    <div className="fixed bottom-5 right-5 z-40 flex flex-col items-end gap-3">
      {ouvert && (
        <section
          aria-label={tr.titre}
          className="flex h-[min(34rem,calc(100dvh-7rem))] w-[min(23rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900"
          role="dialog"
        >
          <header className="flex items-start justify-between gap-3 bg-indigo-700 px-4 py-3 text-white">
            <div>
              <h2 className="font-semibold">{tr.titre}</h2>
              <p className="mt-0.5 text-xs text-indigo-100">{tr.sousTitre}</p>
            </div>
            <button
              aria-label={tr.fermer}
              className="rounded-lg p-1.5 hover:bg-indigo-600 focus:outline-none focus:ring-2 focus:ring-white"
              onClick={() => setOuvert(false)}
              type="button"
            >
              <X aria-hidden="true" size={18} />
            </button>
          </header>

          <div className="flex-1 space-y-3 overflow-y-auto p-4 text-sm">
            <div className="rounded-xl bg-slate-100 p-3 text-slate-700 dark:bg-slate-800 dark:text-slate-200">
              {tr.accueil}
            </div>
            {messages.map((message, index) => (
              <div
                className={`max-w-[90%] whitespace-pre-wrap rounded-xl p-3 ${
                  message.role === 'user'
                    ? 'ml-auto bg-indigo-700 text-white'
                    : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200'
                }`}
                key={`${index}-${message.role}`}
              >
                {message.text}
              </div>
            ))}
            {chargement && (
              <p aria-live="polite" className="text-xs text-slate-500">
                {tr.chargement}
              </p>
            )}
            {erreur && (
              <p aria-live="assertive" className="rounded-lg bg-rose-50 p-2 text-xs text-rose-700 dark:bg-rose-950 dark:text-rose-200">
                {erreur}
              </p>
            )}
            <div ref={finConversationRef} />
          </div>

          <div className="border-t border-slate-200 p-3 dark:border-slate-700">
            {messages.length === 0 && (
              <div className="mb-3 flex flex-wrap gap-2">
                {tr.suggestions.map((suggestion) => (
                  <button
                    className="rounded-full border border-indigo-200 px-2.5 py-1 text-left text-xs text-indigo-700 hover:bg-indigo-50 dark:border-indigo-800 dark:text-indigo-200 dark:hover:bg-slate-800"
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
                className="max-h-24 min-h-10 flex-1 resize-none rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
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
                className="self-end rounded-xl bg-indigo-700 p-2.5 text-white hover:bg-indigo-800 disabled:cursor-not-allowed disabled:opacity-50"
                disabled={!question.trim() || chargement}
                onClick={() => void envoyerQuestion()}
                type="button"
              >
                <Send aria-hidden="true" size={18} />
              </button>
            </div>
            <p className="mt-2 flex items-start gap-1.5 text-[11px] leading-4 text-slate-500 dark:text-slate-400">
              <ShieldCheck aria-hidden="true" className="mt-0.5 shrink-0" size={13} />
              {tr.confidentialite}
            </p>
          </div>
        </section>
      )}

      <button
        aria-expanded={ouvert}
        aria-label={ouvert ? tr.fermer : tr.bouton}
        className="flex items-center gap-2 rounded-full bg-indigo-700 px-4 py-3 font-medium text-white shadow-lg transition hover:bg-indigo-800 focus:outline-none focus:ring-4 focus:ring-indigo-300"
        onClick={() => setOuvert((valeur) => !valeur)}
        type="button"
      >
        {ouvert ? <X aria-hidden="true" size={19} /> : <MessageCircle aria-hidden="true" size={19} />}
        <span>{ouvert ? tr.fermer : tr.bouton}</span>
      </button>
    </div>
  );
}
