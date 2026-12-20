import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import SaveEndpointModal from './SaveEndpointModal';
import { useSavedCohorts } from '../hooks/useSavedCohorts';
import { useSaveEndpoint } from '../hooks/useSaveEndpoint';
import { cohortBodyOf } from '../api/savedCohorts';
import { useAppDispatch } from '../../../hooks/redux';
import { setTableFilters } from '../store';
import {
  agentCallQueries,
  runAgentCount,
  runAgentRows,
  type AgentCall,
  type AgentCallResult,
  type CohortCriterion,
} from '../api/agent';
import { qs } from '../utils/queryString';

/** Cells that link to an IVe record page. */
const RECORD_LINKS: Record<string, (id: unknown) => string> = {
  person_id: (id) => `/ive/person/${id}`,
  visit_occurrence_id: (id) => `/ive/visit/${id}`,
};

const isConceptList = (key: string, value: unknown): value is number[] =>
  key.endsWith('_concept_id') && Array.isArray(value);

/**
 * Narrow each `*_concept_id` filter to the selected ids. A filter holding none
 * of them is left whole: the user picked within other filters, not this one,
 * and emptying it would drop the filter and widen the query to every row.
 */
const onlySelected = (filters: Record<string, unknown>, selected: Set<string>) =>
  Object.fromEntries(
    Object.entries(filters).map(([k, v]) => {
      if (!isConceptList(k, v)) return [k, v];
      const kept = v.filter((id) => selected.has(String(id)));
      return [k, kept.length ? kept : v];
    }),
  );

const applySelected = (call: AgentCall, selected: Set<string>): AgentCall => {
  if (!selected.size) return call;
  if (call.type === 'cohort') {
    const criteria = ((call.body.criteria as CohortCriterion[]) || []).map((c) => ({
      ...c,
      filters: onlySelected(c.filters, selected),
    }));
    return { ...call, body: { ...call.body, criteria } };
  }
  return { ...call, body: onlySelected(call.body, selected) };
};

const sameSet = (a: Set<string>, b: Set<string>) => a.size === b.size && [...a].every((x) => b.has(x));

/**
 * One planned OMOP call: runs it through the normal OMOP API (the model never
 * sees the result), then shows the count or rows, with the exact requests.
 * For a table, rows and count are separate requests: the rows show as soon as
 * they land and the total fills in after.
 *
 * When the plan has concept badges, nothing runs until the user presses
 * "Run request": they first select the concepts to keep (none selected = the
 * whole plan). Changing the selection afterwards waits for "Update request".
 */
interface AgentCallCardProps {
  call: AgentCall;
  /** Called with the request and the selected concept ids each time the user runs it from the card. */
  onRun?: (call: AgentCall, selected: string[]) => void;
}

const AgentCallCard: React.FC<AgentCallCardProps> = ({ call: planned, onRun }) => {
  const navigate = useNavigate();
  const dispatch = useAppDispatch();
  const { saveCohort } = useSavedCohorts();
  const saveEndpoint = useSaveEndpoint();
  // Inline "Save as cohort" form: the name being typed, or null when closed.
  const [cohortName, setCohortName] = useState<string | null>(null);
  const [savedCohortId, setSavedCohortId] = useState<string | null>(null);
  const [endpointOpen, setEndpointOpen] = useState(false);
  const [result, setResult] = useState<AgentCallResult | null>(null);
  const [count, setCount] = useState<number | null>(null);
  const [countError, setCountError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showTrace, setShowTrace] = useState(false);
  const hasConcepts = Object.keys(planned.concepts).length > 0;
  // Concept ids selected in the badges (pending) and in the running request
  // (applied). applied = null: not run yet, waiting for the selection.
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [applied, setApplied] = useState<Set<string> | null>(() => (hasConcepts ? null : new Set()));

  // A new plan starts unselected and unrun. Reset during render rather than
  // in an effect, so the query below never runs the new plan with old state.
  const [owner, setOwner] = useState(planned);
  if (owner !== planned) {
    setOwner(planned);
    setSelected(new Set());
    setApplied(hasConcepts ? null : new Set());
  }

  /** The request that runs; null until the user runs it. */
  const runCall = useMemo(() => (applied ? applySelected(planned, applied) : null), [planned, applied]);
  /** The request as shown: the running one, or the pending selection before the first run. */
  const call = useMemo(() => runCall ?? applySelected(planned, selected), [runCall, planned, selected]);
  const dirty = applied === null || !sameSet(selected, applied);

  const runSelection = () => {
    const next = new Set(selected);
    setApplied(next);
    onRun?.(applySelected(planned, next), [...next]);
  };

  const toggleConcept = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  useEffect(() => {
    if (!runCall) return;
    const call = runCall;
    let cancelled = false;
    setResult(null);
    setCount(null);
    setCountError(null);
    setError(null);
    const isCount = call.view === 'count';
    // Count view: the count is the result. Table view: a failed count only
    // drops the "of N"; the rows still show.
    runAgentCount(call)
      .then((n) => !cancelled && setCount(n))
      .catch((e: Error) => !cancelled && (isCount ? setError(e.message) : setCountError(e.message)));
    if (!isCount) {
      runAgentRows(call)
        .then((r) => !cancelled && setResult(r))
        .catch((e: Error) => !cancelled && setError(e.message));
    }
    return () => {
      cancelled = true;
    };
  }, [runCall]);

  // Both saves take the request as shown: the one that ran, or the pending
  // selection before the first run.
  const cohortSavable = !!cohortBodyOf(call);
  const confirmSaveCohort = () => {
    const saved = saveCohort(call, cohortName ?? '');
    if (saved) setSavedCohortId(saved.id);
    setCohortName(null);
  };

  // A single-table result opens in that table's page, which pages, sorts and
  // filters. Its filters are the same search body the card posts, so they
  // carry over as-is (the page's filters live in the ive slice per table).
  const openInTable = () => {
    dispatch(setTableFilters({ table: call.table, filters: call.body }));
    navigate(`/ive/table/${encodeURIComponent(call.table)}`);
  };

  const conceptIds = Object.keys(planned.concepts);
  const shown = result?.rows?.length ?? 0;
  const queries = agentCallQueries(call);
  const traceQueries = queries.rows ? [queries.rows, queries.count] : [queries.count];

  return (
    <div className="mt-3 rounded-xl border border-slate-200 dark:border-slate-700/60 bg-slate-50/60 dark:bg-slate-900/40 overflow-hidden">
      <div className="px-3 py-2 flex items-center justify-between gap-3 border-b border-slate-200/70 dark:border-slate-700/40">
        <div className="min-w-0">
          <p className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">{call.title}</p>
          <p className="text-[10px] text-slate-500 dark:text-slate-400 font-mono truncate">
            {call.type === 'cohort'
              ? `patients matching ${call.body.match === 'any' ? 'any' : 'all'} of these`
              : call.table}
          </p>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => setCohortName(call.title)}
            disabled={!cohortSavable}
            className="inline-flex items-center gap-0.5 text-[11px] text-primary hover:underline disabled:opacity-40 disabled:no-underline disabled:cursor-not-allowed"
            title={
              cohortSavable
                ? 'Save the patients this request finds as a cohort definition'
                : `${call.table} has no person_id, so it can't define a cohort`
            }
          >
            <span className="material-symbols-outlined text-sm leading-none" aria-hidden>
              group_add
            </span>
            Save as cohort
          </button>
          <button
            type="button"
            onClick={() => setEndpointOpen(true)}
            className="inline-flex items-center gap-0.5 text-[11px] text-slate-600 dark:text-slate-300 hover:underline"
            title="Save this API request as an endpoint"
          >
            <span className="material-symbols-outlined text-sm leading-none" aria-hidden>
              bookmark_add
            </span>
            Save as endpoint
          </button>
          <button
            onClick={() => setShowTrace((v) => !v)}
            className="text-[11px] text-amber-600 dark:text-amber-400/90 hover:underline"
          >
            {showTrace ? 'Hide request' : 'View request'}
          </button>
        </div>
      </div>

      {cohortName !== null && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            confirmSaveCohort();
          }}
          className="px-3 py-2 flex flex-wrap items-center gap-2 border-b border-slate-200/70 dark:border-slate-700/40"
        >
          <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300" htmlFor="save-cohort-name">
            Cohort name
          </label>
          <input
            id="save-cohort-name"
            autoFocus
            value={cohortName}
            onChange={(e) => setCohortName(e.target.value)}
            className="flex-1 min-w-[12rem] text-xs px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-primary/40"
          />
          <button
            type="submit"
            disabled={!cohortName.trim()}
            className="text-[11px] font-semibold px-2.5 py-1 rounded-md bg-primary text-white hover:opacity-90 disabled:opacity-40"
          >
            Save
          </button>
          <button
            type="button"
            onClick={() => setCohortName(null)}
            className="text-[11px] text-slate-500 hover:underline"
          >
            Cancel
          </button>
          <p className="basis-full text-[10px] text-slate-500">
            Saved in this browser only. The cohort keeps this request and re-runs it to list its patients; each
            patient's start and end dates are their observation period.
          </p>
        </form>
      )}

      {savedCohortId && (
        <div className="px-3 py-1.5 flex items-center gap-2 text-[11px] text-emerald-700 dark:text-emerald-400 border-b border-slate-200/70 dark:border-slate-700/40">
          <span className="material-symbols-outlined text-sm leading-none" aria-hidden>
            check_circle
          </span>
          Saved as a cohort definition.
          <button type="button" onClick={() => navigate(`/ive/cohort/${savedCohortId}`)} className="text-primary hover:underline">
            Open it
          </button>
        </div>
      )}

      <SaveEndpointModal
        isOpen={endpointOpen}
        onClose={() => setEndpointOpen(false)}
        endpoint={{ endpoint: call.endpoint, method: call.method, params: { body: call.body } }}
        availableAttributes={result?.header ?? []}
        defaultAttributes={result?.header ?? []}
        initialValues={{ description: call.title, countOnly: call.view === 'count' }}
        onSave={async (opts) => {
          const ok = await saveEndpoint({ endpoint: call.endpoint, method: call.method, body: call.body }, opts);
          if (ok) setEndpointOpen(false);
        }}
      />

      {showTrace && (
        <div className="px-3 py-2 border-b border-slate-200/70 dark:border-slate-700/40 space-y-2">
          {traceQueries.map((q) => (
            <div key={qs(q)} className="flex items-center gap-2 min-w-0">
              <span className="text-[9px] font-black bg-indigo-500 text-white px-1.5 py-0.5 rounded uppercase">{call.method}</span>
              <span className="text-[10px] font-mono text-slate-700 dark:text-slate-300 break-all">
                {call.endpoint}?{qs(q)}
              </span>
            </div>
          ))}
          <pre className="text-[10px] font-mono text-slate-600 dark:text-slate-400 bg-white dark:bg-slate-800/80 border border-slate-200/70 dark:border-slate-700/30 rounded p-2 overflow-x-auto">
            {JSON.stringify(call.body, null, 2)}
          </pre>
        </div>
      )}

      {call.type === 'cohort' && (
        <ul className="px-3 py-2 space-y-1 border-b border-slate-200/70 dark:border-slate-700/40">
          {((call.body.criteria as CohortCriterion[]) || []).map((c, i) => (
            <li key={i} className="flex items-start gap-1.5 text-[11px] text-slate-700 dark:text-slate-300">
              <span
                className={`material-symbols-outlined text-sm ${c.exclude ? 'text-rose-500' : 'text-emerald-500'}`}
                aria-hidden
              >
                {c.exclude ? 'block' : 'check'}
              </span>
              <span className="min-w-0">
                {c.exclude ? 'without ' : ''}
                <span className="font-mono">{c.table}</span>
                {Object.entries(c.filters).map(([k, v]) => (
                  <span key={k} className="text-slate-500">
                    {' · '}
                    {k}
                    {Array.isArray(v) ? ` (${v.length})` : ''}
                  </span>
                ))}
              </span>
            </li>
          ))}
        </ul>
      )}

      {conceptIds.length > 0 && (
        <div className="px-3 py-2 flex flex-wrap items-center gap-1.5 border-b border-slate-200/70 dark:border-slate-700/40">
          {conceptIds.map((id) => {
            const isSelected = selected.has(id);
            return (
              <button
                key={id}
                type="button"
                role="checkbox"
                aria-checked={isSelected}
                onClick={() => toggleConcept(id)}
                className={`inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full border cursor-pointer transition-colors ${
                  isSelected
                    ? 'pl-1 bg-indigo-100 dark:bg-indigo-900/50 border-indigo-400 dark:border-indigo-500 text-indigo-800 dark:text-indigo-200'
                    : 'bg-indigo-50 dark:bg-indigo-900/20 border-indigo-100 dark:border-indigo-800/40 text-indigo-700 dark:text-indigo-300 hover:border-indigo-300 dark:hover:border-indigo-600'
                }`}
                title={`concept_id ${id} — click to ${isSelected ? 'deselect' : 'select'}`}
              >
                {isSelected && (
                  <span
                    className="material-symbols-outlined text-sm leading-none"
                    style={{ fontVariationSettings: "'FILL' 1" }}
                    aria-hidden
                  >
                    check_circle
                  </span>
                )}
                {planned.concepts[id]} <span className="font-mono opacity-70">{id}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={runSelection}
            disabled={!dirty}
            className="ml-auto inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-1 rounded-md bg-primary text-white hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <span className="material-symbols-outlined text-sm leading-none" aria-hidden>
              {applied ? 'refresh' : 'play_arrow'}
            </span>
            {applied ? 'Update request' : 'Run request'}
          </button>
        </div>
      )}

      <div className="px-3 py-2">
        {!applied ? (
          <p className="text-xs text-slate-500">
            {selected.size
              ? `Run the request with the ${selected.size} selected concept${selected.size === 1 ? '' : 's'}.`
              : 'Select the concepts to keep, then run the request. Run it with none selected to use them all.'}
          </p>
        ) : error ? (
          <p className="text-xs text-rose-600 dark:text-rose-400">Query failed: {error}</p>
        ) : call.view === 'count' ? (
          count === null ? (
            <p className="text-xs text-slate-400 italic animate-pulse">Counting…</p>
          ) : (
            <p className="text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
              {count.toLocaleString()}
              <span className="ml-2 text-xs font-medium text-slate-500">matching rows</span>
            </p>
          )
        ) : !result ? (
          <p className="text-xs text-slate-400 italic animate-pulse">Running query…</p>
        ) : !shown ? (
          <p className="text-xs text-slate-500">No matching rows.</p>
        ) : (
          <>
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
              <p className="text-[10px] text-slate-500">
                Showing {shown.toLocaleString()}{' '}
                {count !== null ? (
                  `of ${count.toLocaleString()} rows`
                ) : countError ? (
                  <span title={countError}>rows (total unavailable)</span>
                ) : (
                  <>
                    rows <span className="italic animate-pulse">· counting…</span>
                  </>
                )}
              </p>
              {call.type === 'search' && (
                <button
                  type="button"
                  onClick={openInTable}
                  className="inline-flex items-center gap-0.5 text-[11px] text-primary hover:underline"
                  title={`Open every matching row in the ${call.table} table view (paging, sorting, columns)`}
                >
                  Open in table view
                  <span className="material-symbols-outlined text-sm leading-none" aria-hidden>
                    open_in_new
                  </span>
                </button>
              )}
            </div>
            <div className="overflow-x-auto custom-scrollbar rounded border border-slate-200/70 dark:border-slate-700/40">
              <table className="text-[11px] w-max min-w-full">
                <thead className="sticky top-0 bg-slate-100 dark:bg-slate-800">
                  <tr>
                    {result.header!.map((h) => (
                      <th key={h} className="px-2 py-1 text-left font-semibold text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {result.rows!.map((row, i) => (
                    <tr key={i} className="border-t border-slate-200/60 dark:border-slate-700/40">
                      {row.map((cell, j) => {
                        const col = result.header![j];
                        const link = RECORD_LINKS[col];
                        const name = col.endsWith('_concept_id') ? call.concepts[String(cell)] : undefined;
                        return (
                          <td key={j} className="px-2 py-1 whitespace-nowrap text-slate-700 dark:text-slate-300 font-mono" title={name}>
                            {link && cell !== null && cell !== undefined ? (
                              <Link to={link(cell)} className="text-primary hover:underline">
                                {String(cell)}
                              </Link>
                            ) : cell === null || cell === undefined ? (
                              <span className="text-slate-300 dark:text-slate-600">—</span>
                            ) : (
                              String(cell)
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
};

export default AgentCallCard;
