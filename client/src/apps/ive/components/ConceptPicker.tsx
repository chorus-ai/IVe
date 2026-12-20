import React, { useEffect, useRef, useState } from 'react';
import { apiFetch } from '../../../hooks/useApiFetch';
import type { Concept } from '../types';
import type { CohortDomain, PickedConcept } from '../hooks/useCohortBuilder';

interface Props {
  domain: CohortDomain;
  value: PickedConcept[];
  onChange: (next: PickedConcept[]) => void;
  /** Shown when nothing is picked. */
  emptyHint?: string;
}

const SEARCH_LIMIT = 30;

/**
 * Chosen concepts as chips, plus a search over one domain's column only (so
 * every hit occurs in the data). Used by the cohort builder and the cohort
 * widgets' settings.
 */
const ConceptPicker: React.FC<Props> = ({ domain, value, onChange, emptyHint }) => {
  const [term, setTerm] = useState('');
  const [results, setResults] = useState<Concept[]>([]);
  const [loading, setLoading] = useState(false);
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (debounce.current) clearTimeout(debounce.current);
    const q = term.trim();
    if (q.length < 2) {
      setResults([]);
      return;
    }
    debounce.current = setTimeout(async () => {
      setLoading(true);
      try {
        const params = new URLSearchParams({
          name: q,
          table: domain.table,
          column: domain.conceptColumn,
          page: '1',
          pageSize: String(SEARCH_LIMIT),
        });
        const data = await apiFetch<Concept[]>(`/api/vocab/concept/search?${params}`);
        setResults(Array.isArray(data) ? data : []);
      } catch {
        setResults([]); // 404 = no match
      } finally {
        setLoading(false);
      }
    }, 300);
    return () => {
      if (debounce.current) clearTimeout(debounce.current);
    };
  }, [term, domain.table, domain.conceptColumn]);

  const isPicked = (id: number) => value.some((c) => c.id === id);
  const toggle = (c: Concept) =>
    onChange(
      isPicked(c.concept_id)
        ? value.filter((p) => p.id !== c.concept_id)
        : [...value, { id: c.concept_id, name: c.concept_name }],
    );
  const addAll = () =>
    onChange([
      ...value,
      ...results.filter((r) => !isPicked(r.concept_id)).map((r) => ({ id: r.concept_id, name: r.concept_name })),
    ]);

  return (
    <div className="space-y-3">
      {/* Chosen concepts */}
      <div className="flex flex-wrap gap-1.5 min-h-[1.75rem] items-center">
        {value.length === 0 ? (
          <span className="text-xs text-slate-500 dark:text-slate-400 italic">
            {emptyHint ?? `No concepts chosen: any ${domain.label.toLowerCase()} record counts.`}
          </span>
        ) : (
          value.map((c) => (
            <span
              key={c.id}
              className="inline-flex items-center gap-1 text-xs pl-2.5 pr-1 py-0.5 rounded-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
            >
              {c.name}
              <span className="font-mono text-[10px] text-slate-400">{c.id}</span>
              <button
                type="button"
                onClick={() => onChange(value.filter((p) => p.id !== c.id))}
                className="material-symbols-outlined text-sm text-slate-400 hover:text-rose-500"
                aria-label={`Remove ${c.name}`}
              >
                close
              </button>
            </span>
          ))
        )}
        {value.length > 1 && <span className="text-[11px] text-slate-500">(any of these)</span>}
      </div>

      {/* Concept search, limited to this domain's column */}
      <div>
        <div className="flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5">
          <span className="material-symbols-outlined text-base text-slate-400">search</span>
          <input
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            placeholder={`Search ${domain.label.toLowerCase()} concepts…`}
            className="w-full bg-transparent text-sm text-slate-900 dark:text-white placeholder:text-slate-400 outline-none border-0 focus:ring-0 p-0"
          />
          {loading && <span className="material-symbols-outlined text-base text-primary animate-spin">progress_activity</span>}
        </div>
        {term.trim().length >= 2 && !loading && (
          <div className="mt-1.5 max-h-56 overflow-y-auto custom-scrollbar rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900">
            {results.length === 0 ? (
              <p className="px-3 py-2 text-xs text-slate-500">
                No {domain.label.toLowerCase()} concept named "{term.trim()}" in this data.
              </p>
            ) : (
              <>
                <div className="flex items-center justify-between px-3 py-1.5 border-b border-slate-100 dark:border-slate-800 text-[11px] text-slate-500">
                  <span>{results.length}{results.length === SEARCH_LIMIT ? '+' : ''} found</span>
                  <button type="button" onClick={addAll} className="font-bold text-primary hover:underline">
                    Add all
                  </button>
                </div>
                {results.map((r) => (
                  <button
                    type="button"
                    key={r.concept_id}
                    onClick={() => toggle(r)}
                    className="w-full flex items-center justify-between gap-3 px-3 py-1.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <span className="min-w-0 flex flex-col">
                      <span className="text-xs text-slate-800 dark:text-slate-200 truncate">{r.concept_name}</span>
                      <span className="text-[10px] font-mono text-slate-400">
                        {r.vocabulary_id} · {r.concept_id}
                      </span>
                    </span>
                    <span
                      className={`material-symbols-outlined text-base ${isPicked(r.concept_id) ? 'text-primary' : 'text-slate-300'}`}
                    >
                      {isPicked(r.concept_id) ? 'check_box' : 'check_box_outline_blank'}
                    </span>
                  </button>
                ))}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export default ConceptPicker;
