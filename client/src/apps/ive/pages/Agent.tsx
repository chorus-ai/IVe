import React, { useState, useRef, useEffect } from 'react';
import { askAgent, getAgentQuota, planAsHistory, type AgentCall, type AgentCallRun, type AgentPlan, type AgentQuota, type AgentTurn, type AgentUsage } from '../api/agent';
import AgentCallCard from '../components/AgentCallCard';
import AgentMarkdown from '../components/AgentMarkdown';

interface Message {
  id: string;
  role: 'user' | 'agent';
  content: string;
  timestamp: Date;
  plan?: AgentPlan;
  /** Calls the user ran from their card, by index in plan.calls. */
  runs?: Record<number, AgentCallRun>;
  error?: boolean;
}

const INTRO =
  'Ask a question about this OMOP database. I turn it into OMOP searches that run on your screen. ' +
  'I only see the database structure and vocabulary, never the results, so I can find and show records but cannot summarize them for you.';

const SUGGESTIONS = ['Who received norepinephrine?', 'Patients diagnosed with sepsis', 'How many emergency room visits?'];

/** Earlier turns as plain text, for follow-ups like "only the first 10". */
const toHistory = (messages: Message[]): AgentTurn[] =>
  messages
    .filter((m) => m.id !== 'intro' && !m.error)
    .map((m) => ({
      role: m.role === 'user' ? 'user' : 'assistant',
      content: m.plan ? planAsHistory(m.plan, m.runs) : m.content,
    }));

const fmt = (n: number) => n.toLocaleString();

/** Tokens sent and received for one question; the tooltip splits the input by price. */
const UsageLine: React.FC<{ usage: AgentUsage }> = ({ usage: u }) => {
  const sent = u.inputTokens + u.cacheWriteTokens + u.cacheReadTokens;
  const title = [
    `${u.modelCalls} model call${u.modelCalls === 1 ? '' : 's'}${u.model ? ` · ${u.model}` : ''}`,
    `Input, full price: ${fmt(u.inputTokens)}`,
    `Cache write (1.25×): ${fmt(u.cacheWriteTokens)}`,
    `Cache read (0.1×): ${fmt(u.cacheReadTokens)}`,
    `Output: ${fmt(u.outputTokens)}`,
  ].join('\n');
  return (
    <span className="text-[10px] text-slate-400 font-mono" title={title}>
      {fmt(sent)} tokens sent
      {u.cacheReadTokens > 0 && ` (${fmt(u.cacheReadTokens)} cached)`}
      {u.cacheReadTokens === 0 && u.cacheWriteTokens > 0 && ` (${fmt(u.cacheWriteTokens)} cache write)`}
      {` · ${fmt(u.outputTokens)} out`}
    </span>
  );
};

const AgentView: React.FC = () => {
  const [messages, setMessages] = useState<Message[]>([
    { id: 'intro', role: 'agent', content: INTRO, timestamp: new Date() },
  ]);
  const [inputValue, setInputValue] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const [lookupsOpenId, setLookupsOpenId] = useState<string | null>(null);
  const [quota, setQuota] = useState<AgentQuota | null>(null);
  const chatRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    getAgentQuota()
      .then(setQuota)
      .catch(() => setQuota(null));
  }, []);

  const outOfQuestions = !!quota && quota.limit > 0 && quota.used >= quota.limit;

  useEffect(() => {
    // Scroll only the chat pane. scrollIntoView would also scroll the IVe
    // layout (overflow-hidden), pushing the header out of reach.
    const el = chatRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [messages, isTyping]);

  const recordRun = (messageId: string, index: number, call: AgentCall, selected: string[]) =>
    setMessages((prev) =>
      prev.map((m) => (m.id === messageId ? { ...m, runs: { ...m.runs, [index]: { call, selected } } } : m)),
    );

  const handleSend = async () => {
    const text = inputValue.trim();
    if (!text || isTyping || outOfQuestions) return;

    const history = toHistory(messages);
    setMessages((prev) => [...prev, { id: `u${Date.now()}`, role: 'user', content: text, timestamp: new Date() }]);
    setInputValue('');
    setIsTyping(true);

    try {
      const plan = await askAgent(text, history);
      if (plan.quota) setQuota(plan.quota);
      setMessages((prev) => [
        ...prev,
        { id: `a${Date.now()}`, role: 'agent', content: plan.explanation, timestamp: new Date(), plan },
      ]);
    } catch (e) {
      const err = e as Error & { data?: { detail?: string } };
      setMessages((prev) => [
        ...prev,
        {
          id: `e${Date.now()}`,
          role: 'agent',
          content: err.data?.detail || err.message || 'The agent request failed.',
          timestamp: new Date(),
          error: true,
        },
      ]);
      // A failed question can still have used a model call.
      getAgentQuota()
        .then(setQuota)
        .catch(() => undefined);
    } finally {
      setIsTyping(false);
    }
  };

  return (
    <div className="flex flex-col flex-1 min-h-0 bg-slate-50 dark:bg-slate-950">
      {/* Header */}
      <div className="px-6 py-4 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-indigo-500/10 flex items-center justify-center text-indigo-500">
            <span className="material-symbols-outlined">smart_toy</span>
          </div>
          <div>
            <h1 className="text-sm font-bold text-slate-900 dark:text-white">Clinical Assistant</h1>
            <p className="text-[10px] text-slate-500 dark:text-slate-400 font-medium uppercase tracking-widest">
              Natural Language interface
            </p>
          </div>
        </div>
        <div
          className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-100 dark:border-emerald-800/50"
          title="Claude receives your question, the database structure and concept names. It plans the searches; the results go only to your screen."
        >
          <span className="material-symbols-outlined text-emerald-500 text-sm">shield</span>
          <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 uppercase tracking-tighter">
            AI never sees patient data
          </span>
        </div>
      </div>

      {/* Chat Area */}
      <div ref={chatRef} className="flex-1 min-h-0 overflow-y-auto p-4 md:p-6 space-y-6 custom-scrollbar">
        {messages.map((msg) => (
          <div key={msg.id}>
            {msg.role === 'user' ? (
              <div className="flex justify-end">
                <p className="bg-blue-500/15 border border-blue-500/30 text-slate-700 dark:text-slate-200 rounded-2xl rounded-br-sm px-4 py-2 max-w-[80%] text-sm">
                  {msg.content}
                </p>
              </div>
            ) : (
              <div className="flex justify-start">
                <div
                  className={`border rounded-2xl rounded-bl-sm px-4 py-3 w-full max-w-[80%] text-sm shadow-sm ${
                    msg.error
                      ? 'bg-rose-50 dark:bg-rose-900/10 border-rose-200 dark:border-rose-800/40 text-rose-700 dark:text-rose-300'
                      : 'bg-white dark:bg-slate-800/60 border-slate-200 dark:border-slate-700/60 text-slate-700 dark:text-slate-200'
                  }`}
                >
                  {msg.error ? <p>{msg.content}</p> : <AgentMarkdown>{msg.content}</AgentMarkdown>}

                  {msg.plan?.calls.map((call, i) => (
                    <AgentCallCard
                      key={i}
                      call={call}
                      onRun={(ran, selected) => recordRun(msg.id, i, ran, selected)}
                    />
                  ))}

                  {!!msg.plan?.lookups.length && (
                    <div className="mt-2">
                      <button
                        onClick={() => setLookupsOpenId(lookupsOpenId === msg.id ? null : msg.id)}
                        className="text-[11px] text-slate-500 hover:underline"
                      >
                        ▸ {msg.plan.lookups.length} vocabulary lookup{msg.plan.lookups.length > 1 ? 's' : ''}
                      </button>
                      {lookupsOpenId === msg.id && (
                        <ul className="mt-1 space-y-0.5 text-[10px] font-mono text-slate-500 dark:text-slate-400">
                          {msg.plan.lookups.map((l, i) => (
                            <li key={i}>
                              "{l.query}" in {l.table && l.column ? `${l.table}.${l.column}` : l.table || l.column || 'any column'} → {l.found} concept{l.found === 1 ? '' : 's'}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}

                  <div className="flex justify-end items-center gap-3 mt-1">
                    {msg.plan?.usage && <UsageLine usage={msg.plan.usage} />}
                    <span className="text-[10px] text-slate-400">
                      {msg.timestamp.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                </div>
              </div>
            )}
          </div>
        ))}

        {isTyping && (
          <div className="flex justify-start">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl rounded-bl-none px-4 py-3 shadow-sm flex items-center gap-3">
              <div className="flex gap-1.5">
                <div className="w-1.5 h-1.5 bg-indigo-400 rounded-full animate-bounce"></div>
                <div className="w-1.5 h-1.5 bg-indigo-400 rounded-full animate-bounce [animation-delay:-0.15s]"></div>
                <div className="w-1.5 h-1.5 bg-indigo-400 rounded-full animate-bounce [animation-delay:-0.3s]"></div>
              </div>
              <span className="text-[11px] text-slate-400">Planning queries…</span>
            </div>
          </div>
        )}
      </div>

      {/* Input Area */}
      <div className="p-4 md:p-6 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800">
        <div className="max-w-4xl mx-auto flex gap-3">
          <div className="relative flex-1">
            <input
              type="text"
              value={inputValue}
              maxLength={2000}
              onChange={(e) => setInputValue(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleSend()}
              placeholder="Ask anything about the OMOP dataset..."
              className="w-full px-4 py-3 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-all text-slate-700 dark:text-slate-200"
            />
          </div>
          <button
            onClick={handleSend}
            disabled={!inputValue.trim() || isTyping || outOfQuestions}
            className="bg-indigo-500 hover:bg-indigo-600 disabled:opacity-50 disabled:hover:bg-indigo-500 text-white w-12 h-12 rounded-xl flex items-center justify-center transition-all active:scale-95 shadow-lg shadow-indigo-500/20 shrink-0"
          >
            <span className="material-symbols-outlined">send</span>
          </button>
        </div>
        {quota && quota.limit > 0 && (
          <p
            className={`max-w-4xl mx-auto mt-2 text-[10px] text-right tabular-nums ${
              outOfQuestions ? 'text-rose-500' : 'text-slate-400'
            }`}
          >
            {outOfQuestions
              ? `Daily limit of ${quota.limit} questions reached. Resets at 00:00 UTC.`
              : `${quota.used} of ${quota.limit} questions used today`}
          </p>
        )}
        <div className="max-w-4xl mx-auto mt-4 flex flex-wrap gap-2 justify-center">
          {SUGGESTIONS.map((suggestion) => (
            <button
              key={suggestion}
              onClick={() => setInputValue(suggestion)}
              className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-widest hover:border-indigo-500/50 hover:text-indigo-500 transition-all bg-white dark:bg-slate-900 shadow-sm"
            >
              {suggestion}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};

export default AgentView;
