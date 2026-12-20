import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useAppDispatch, useAppSelector } from '../../../../../hooks/redux';
import { getOmopRows, type OmopTabularResponse } from '../../../api/omop';
import { loadConcept } from '../../../api/concepts';
import { usePersonVisits } from '../../../hooks/usePersonVisits';
import WidgetFrame from '../WidgetFrame';
import type { WidgetComponentProps } from '../types';
import { CohortWidgetConfig, personOf } from './settings';
import { RequestSpec, useTemplatedFetch } from './requestTemplate';

export interface PersonTopConceptsConfig extends CohortWidgetConfig {
  /**
   * Optional custom request template; overrides the built-in table query.
   * Placeholders: {{personId}}, {{table}}, {{conceptCol}}, {{limit}}.
   * Must return { header, rows } including the conceptCol column.
   */
  request?: RequestSpec;
}

/** One occurrence of a concept: when, and under which visit. */
interface ConceptEvent {
  ts: number | null;
  /** Date-only column: show the day, not a fake midnight. */
  dateOnly: boolean;
  visitId: unknown;
}

interface ConceptItem {
  id: string;
  count: number;
  events: ConceptEvent[];
}

/** Matches listed while searching (the search covers every concept, not just the top N). */
const SEARCH_MAX = 50;
/** Events listed in a row's hover before "+N more". */
const HOVER_EVENTS_MAX = 12;

/**
 * The row's event time column: the table's start datetime, else any datetime,
 * else the start date, else any date (condition_start_datetime,
 * measurement_datetime, procedure_date…). Null when there's none, e.g. a
 * custom request that returns only the concept column.
 */
const timeColumn = (header: string[]): { idx: number; dateOnly: boolean } | null => {
  const find = (re: RegExp) => header.findIndex((h) => re.test(h));
  for (const [re, dateOnly] of [
    [/_start_datetime$/, false],
    [/_datetime$/, false],
    [/_start_date$/, true],
    [/_date$/, true],
  ] as const) {
    const idx = find(re);
    if (idx >= 0) return { idx, dateOnly };
  }
  return null;
};

const fmtEvent = (e: ConceptEvent) => {
  if (e.ts == null) return '—';
  const iso = new Date(e.ts).toISOString();
  return e.dateOnly ? iso.slice(0, 10) : iso.replace('T', ' ').slice(0, 16);
};

const PersonTopConceptsWidget: React.FC<WidgetComponentProps<PersonTopConceptsConfig>> = ({
  title, config, isEditMode, onRemove, onEdit,
}) => {
  const personId = personOf(config);
  const table = config.table ?? 'condition_occurrence';
  const conceptCol = config.conceptCol ?? 'condition_concept_id';
  const limit = config.limit ?? config.topN ?? 8;
  const color = config.color ?? '#f97316';

  const dispatch = useAppDispatch();
  const conceptsState = useAppSelector((s) => s.ive.concepts);
  const { visitLabel } = usePersonVisits(personId);
  // Every concept of the subject, most frequent first; the list shows the top `limit`.
  const [all, setAll] = useState<ConceptItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [total, setTotal] = useState(0);
  const [query, setQuery] = useState('');
  const [hover, setHover] = useState<{ id: string; top?: number; bottom?: number; left: number } | null>(null);

  const templatedFetch = useTemplatedFetch<OmopTabularResponse>(config.request, {
    personId, table, conceptCol, limit,
  });

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setAll([]);
    setTotal(0);

    const load = templatedFetch ?? (() => getOmopRows(table, { page: 1, pageSize: 0 }, { person_id: personId }));
    load()
      .then((res) => {
        if (cancelled) return;
        const idx = res.header.indexOf(conceptCol);
        if (idx < 0) return;
        const time = timeColumn(res.header);
        const visitIdx = res.header.indexOf('visit_occurrence_id');
        const byId = new Map<string, ConceptItem>();
        res.rows.forEach((row) => {
          const cid = row[idx];
          if (cid == null) return;
          const k = String(cid);
          const item = byId.get(k) ?? { id: k, count: 0, events: [] };
          item.count += 1;
          const raw = time ? row[time.idx] : null;
          const ts = raw == null || raw === '' ? NaN : new Date(String(raw)).getTime();
          item.events.push({
            ts: Number.isFinite(ts) ? ts : null,
            dateOnly: time?.dateOnly ?? true,
            visitId: visitIdx >= 0 ? row[visitIdx] : null,
          });
          byId.set(k, item);
        });
        const sorted = [...byId.values()].sort((a, b) => b.count - a.count);
        sorted.forEach((it) => it.events.sort((a, b) => (a.ts ?? Infinity) - (b.ts ?? Infinity)));
        setAll(sorted);
        setTotal(res.rows.length);
      })
      .catch(() => {})
      .finally(() => { if (!cancelled) setLoading(false); });

    return () => { cancelled = true; };
  }, [table, conceptCol, personId, templatedFetch]);

  const q = query.trim().toLowerCase();
  const items = useMemo(() => {
    if (!q) return all.slice(0, limit);
    return all
      .filter((it) => it.id.includes(q) || (conceptsState.byId[it.id]?.concept_name ?? '').toLowerCase().includes(q))
      .slice(0, SEARCH_MAX);
  }, [all, q, limit, conceptsState.byId]);

  // Names for the rows shown; while searching, for every concept, since the
  // search matches on names (cached and de-duplicated, one request per id).
  useEffect(() => {
    (q ? all : items).forEach((it) => loadConcept(dispatch, it.id, conceptsState));
  }, [q, all, items, conceptsState, dispatch]);

  const max = Math.max(1, ...items.map((it) => it.count));
  const hovered = hover ? all.find((it) => it.id === hover.id) : undefined;

  const openHover = (id: string, el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    // Below the row, or above it when it's near the bottom of the window.
    const below = r.bottom + 320 < window.innerHeight;
    setHover(below ? { id, top: r.bottom + 4, left: r.left } : { id, bottom: window.innerHeight - r.top + 4, left: r.left });
  };

  return (
    <WidgetFrame
      title={title}
      isEditMode={isEditMode}
      onRemove={onRemove}
      onEdit={onEdit}
      footer={
        <span className="text-[10px] text-slate-400 font-mono ml-auto">
          {loading
            ? 'loading…'
            : q
              ? `${items.length} of ${all.length} concepts match`
              : `${items.length} of ${total} events`}
        </span>
      }
    >
      <div className="flex flex-col h-full">
        <div className="px-4 pt-3">
          <div className="relative">
            <span className="material-symbols-outlined pointer-events-none absolute left-1.5 top-1/2 -translate-y-1/2 text-[14px] text-slate-400">
              search
            </span>
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search concepts…"
              aria-label={`Search ${title}`}
              className="w-full rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 py-1 pl-6 pr-2 text-[11px] text-slate-700 dark:text-slate-200 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-primary/40"
            />
          </div>
        </div>
        <div className="p-4 space-y-2">
          {loading ? (
            <div className="text-xs text-slate-400">Loading…</div>
          ) : items.length === 0 ? (
            <div className="text-xs text-slate-400">{q ? `No concepts match "${query.trim()}".` : 'No records.'}</div>
          ) : (
            items.map((it) => {
              const rec = conceptsState.byId[it.id];
              return (
                <div
                  key={it.id}
                  className="space-y-0.5 cursor-default rounded -mx-1 px-1 hover:bg-slate-50 dark:hover:bg-slate-800/40"
                  onMouseEnter={(e) => openHover(it.id, e.currentTarget)}
                  onMouseLeave={() => setHover(null)}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="min-w-0 truncate text-slate-700 dark:text-slate-300">
                      {!rec ? (
                        <span className="font-mono text-slate-400">#{it.id}</span>
                      ) : (
                        <span className="font-medium">{rec.concept_name ?? <span className="text-slate-400">—</span>}</span>
                      )}
                    </span>
                    <span className="shrink-0 font-bold text-slate-700 dark:text-slate-300 tabular-nums">{it.count}</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all"
                      style={{ width: `${(it.count / max) * 100}%`, background: color }}
                    />
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Row hover: the concept, then each occurrence's time and visit. In a
          portal, so the widget frame's overflow and transforms can't clip it. */}
      {hover && hovered &&
        createPortal(
          <div
            style={{ position: 'fixed', top: hover.top, bottom: hover.bottom, left: hover.left, zIndex: 50 }}
            className="pointer-events-none w-[360px] max-w-[90vw] rounded-md border border-slate-200 bg-white px-2.5 py-2 text-[11px] text-slate-800 shadow-xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          >
            {(() => {
              const rec = conceptsState.byId[hovered.id];
              return (
                <div className="mb-1.5">
                  <div className="font-semibold text-slate-900 dark:text-slate-50">
                    {rec?.concept_name ?? (conceptsState.loading[hovered.id] ? 'Loading…' : `Concept ${hovered.id}`)}
                  </div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">
                    {[`#${hovered.id}`, rec?.domain_id, rec?.vocabulary_id, rec?.concept_code].filter(Boolean).join(' · ')}
                    {` · ${hovered.count} event${hovered.count === 1 ? '' : 's'}`}
                  </div>
                </div>
              );
            })()}
            <table className="w-full border-collapse text-[10px]">
              <tbody>
                {hovered.events.slice(0, HOVER_EVENTS_MAX).map((e, i) => (
                  <tr key={i} className="border-t border-slate-100 dark:border-slate-800">
                    <td className="py-0.5 pr-2 font-mono whitespace-nowrap align-top text-slate-700 dark:text-slate-300">
                      {fmtEvent(e)}
                    </td>
                    <td className="py-0.5 text-slate-500 dark:text-slate-400">{visitLabel(e.visitId) ?? 'no visit'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {hovered.events.length > HOVER_EVENTS_MAX && (
              <div className="mt-1 text-[10px] text-slate-400">+{hovered.events.length - HOVER_EVENTS_MAX} more</div>
            )}
          </div>,
          document.body,
        )}
    </WidgetFrame>
  );
};

export default PersonTopConceptsWidget;
