import { apiFetch } from '../../../hooks/useApiFetch';
import { postOmop } from './omop';

/**
 * IVe agent (POST /api/ive/agent). The server plans OMOP searches; this
 * client runs them through the normal OMOP API, so results never pass
 * through the model.
 */

export interface CohortCriterion {
  table: string;
  filters: Record<string, unknown>;
  exclude?: boolean;
}

export interface AgentCall {
  title: string;
  /** search: one table's rows; cohort: persons matching criteria across tables */
  type: 'search' | 'cohort';
  /** "person" for cohort calls */
  table: string;
  view: 'table' | 'count';
  method: 'POST';
  endpoint: string;
  query: { page: number; pageSize: number };
  /** search: the filter body; cohort: { match, criteria } */
  body: Record<string, unknown>;
  /** concept_id → concept_name for the ids used in body */
  concepts: Record<string, string>;
}

export interface AgentLookup {
  query: string;
  /** Omitted when the model searched every table/column. */
  table?: string;
  column?: string;
  found: number;
}

export interface AgentQuota {
  used: number;
  /** 0 = no daily limit */
  limit: number;
}

/** Token usage summed over the model calls for one question. */
export interface AgentUsage {
  model?: string;
  modelCalls: number;
  /** Input tokens at full price (not cached). */
  inputTokens: number;
  outputTokens: number;
  /** Prefix tokens written to the prompt cache (1.25× price). */
  cacheWriteTokens: number;
  /** Prefix tokens read from the prompt cache (0.1× price). */
  cacheReadTokens: number;
}

export interface AgentPlan {
  explanation: string;
  calls: AgentCall[];
  lookups: AgentLookup[];
  quota?: AgentQuota;
  usage?: AgentUsage;
}

export interface AgentTurn {
  role: 'user' | 'assistant';
  content: string;
}

export const askAgent = (message: string, history: AgentTurn[]) =>
  apiFetch<AgentPlan>('/api/ive/agent', {
    method: 'POST',
    body: JSON.stringify({ message, history }),
  });

/** Questions used today (UTC) and the daily limit. */
export const getAgentQuota = () => apiFetch<AgentQuota>('/api/ive/agent/usage');

export interface AgentCallResult {
  header?: string[];
  rows?: unknown[][];
  count?: number;
}

/** POST one planned call through the shared OMOP request (polls slow queries). */
const runOmop = (call: AgentCall, query: Record<string, string | number>) =>
  postOmop<AgentCallResult>(call.endpoint, query, call.body);

/**
 * The requests behind one planned call: the rows page (table view only) and
 * the count. Kept separate so a table shows as soon as its rows land, with the
 * total filling in when the (usually slower) count finishes.
 */
/**
 * Rows a result card fetches and shows: a preview, whatever page_size the
 * plan asked for (the server defaults to 50). The count still covers every
 * match, and a saved endpoint keeps the full request.
 */
export const AGENT_PREVIEW_ROWS = 10;

export const agentCallQueries = (call: AgentCall) => ({
  rows:
    call.view === 'count'
      ? null
      : { page: call.query.page, pageSize: Math.min(call.query.pageSize, AGENT_PREVIEW_ROWS) },
  count: { countOnly: 'true' },
});

/** The rows page of a table-view call. */
export const runAgentRows = (call: AgentCall) => runOmop(call, agentCallQueries(call).rows!);

/** How many rows (or persons, for a cohort) match the call. */
export const runAgentCount = (call: AgentCall) =>
  runOmop(call, agentCallQueries(call).count).then((r) => r.count ?? 0);

/**
 * A call the user ran from its card after narrowing it to some of its
 * concepts. `selected` empty = ran the whole plan.
 */
export interface AgentCallRun {
  call: AgentCall;
  selected: string[];
}

/**
 * A plan as plain text, so a follow-up question can refine it. Calls the user
 * narrowed in the UI are written as they ran, with a note naming the kept
 * concepts, so "given the selected, how many…" builds on what they saw.
 */
export const planAsHistory = (plan: AgentPlan, runs: Record<number, AgentCallRun> = {}): string => {
  if (!plan.calls.length) return plan.explanation;
  const calls = plan.calls.map((c, i) => runs[i]?.call ?? c);
  const notes = plan.calls.flatMap((c, i) => {
    const selected = runs[i]?.selected;
    if (!selected?.length) return [];
    const kept = selected.map((id) => `${c.concepts[id] ?? 'concept'} (${id})`).join(', ');
    return [`User selected only these concepts in "${c.title}" and ran it: ${kept}.`];
  });
  const plain = JSON.stringify(
    calls.map((c) =>
      c.type === 'cohort'
        ? { type: 'cohort', ...c.body, view: c.view, page_size: c.query.pageSize }
        : { type: 'search', table: c.table, filters: c.body, view: c.view, page_size: c.query.pageSize },
    ),
  );
  return [plan.explanation, `Plan: ${plain}`, ...notes].join('\n');
};
