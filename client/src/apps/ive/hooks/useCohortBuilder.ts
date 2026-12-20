import { useCallback, useEffect, useState } from 'react';
import { OMOP_TABLE_CARDS } from '../types';
import type { AgentCall, CohortCriterion } from '../api/agent';

/**
 * State for the Cohort Builder page (/ive/cohort/build).
 *
 * A criterion is one domain (Condition, Drug, Gender, …), the concepts chosen
 * in it (any of them matches; none = any record) and an optional date range,
 * as an inclusion criterion (patient must have a matching record) or an
 * exclusion criterion (`exclude`: must have none). Inclusion criteria combine
 * by `match` (all = AND, any = OR); every exclusion criterion always applies. Runs through
 * POST /api/omop/person/cohort-search — the same endpoint the agent uses.
 */

export interface CohortDomain {
  key: string;
  label: string;
  icon: string;
  table: string;
  conceptColumn: string;
  /** Column the date range applies to; none for person attributes. */
  dateColumn?: string;
}

/** Concept column for a domain keyword: e.g. Gender → gender_concept_id. */
const CONCEPT_COLUMN_OVERRIDES: Record<string, string> = { death: 'cause_concept_id' };

const dateColumnOf = (table: string, columns: string[]) =>
  columns.find((c) => c.endsWith('_start_date')) ?? columns.find((c) => c === `${table.split('_')[0]}_date`);

/**
 * The Search page's "Common categories", limited to tables a cohort can use
 * (person, or a table with person_id).
 */
export const COHORT_DOMAINS: CohortDomain[] = OMOP_TABLE_CARDS.flatMap((card) => {
  const columns = card.columns ?? [];
  const table = card.key as string;
  if (table !== 'person' && !columns.includes('person_id')) return [];
  return card.domainKeywords.flatMap((kw) => {
    const guess = CONCEPT_COLUMN_OVERRIDES[kw.toLowerCase()] ?? `${kw.toLowerCase()}_concept_id`;
    const conceptColumn = columns.includes(guess) ? guess : columns.find((c) => c.endsWith('_concept_id'));
    if (!conceptColumn) return [];
    return [{
      key: `${table}.${conceptColumn}`,
      label: kw,
      icon: card.icon,
      table,
      conceptColumn,
      dateColumn: table === 'person' ? undefined : dateColumnOf(table, columns),
    }];
  });
});

export const domainOf = (key: string) => COHORT_DOMAINS.find((d) => d.key === key);

export interface PickedConcept {
  id: number;
  name: string;
}

export interface CohortItem {
  id: string;
  domainKey: string;
  concepts: PickedConcept[];
  dateFrom: string;
  dateTo: string;
  exclude: boolean;
}

export type CohortMatch = 'all' | 'any';

const STORAGE_KEY = 'ive.cohortBuilder.v3';
const PAGE_SIZE = 50;

interface Stored {
  items: CohortItem[];
  match: CohortMatch;
}

const read = (): Stored => {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (raw) {
      const s = JSON.parse(raw) as Stored;
      // Drop criteria whose domain no longer exists.
      return { ...s, items: s.items.filter((i) => domainOf(i.domainKey)) };
    }
  } catch {
    /* storage unavailable or corrupt: start empty */
  }
  return { items: [], match: 'all' };
};

/** One criterion as the cohort-search filter body for its table. */
export const toFilters = (item: CohortItem): Record<string, unknown> => {
  const d = domainOf(item.domainKey)!;
  const filters: Record<string, unknown> = {};
  if (item.concepts.length) filters[d.conceptColumn] = item.concepts.map((c) => c.id);
  if (d.dateColumn && (item.dateFrom || item.dateTo)) {
    // `between` is inclusive; open ends are padded so one date alone works.
    filters[d.dateColumn] = { between: [item.dateFrom || '0001-01-01', item.dateTo || '9999-12-31'] };
  }
  return filters;
};

export function useCohortBuilder() {
  const [state, setState] = useState<Stored>(read);

  useEffect(() => {
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      /* per-tab convenience only */
    }
  }, [state]);

  const addCriterion = useCallback((domainKey: string, exclude = false) => {
    const item: CohortItem = { id: `${Date.now()}`, domainKey, concepts: [], dateFrom: '', dateTo: '', exclude };
    setState((s) => ({ ...s, items: [...s.items, item] }));
  }, []);

  const updateCriterion = useCallback((id: string, patch: Partial<CohortItem>) => {
    setState((s) => ({ ...s, items: s.items.map((i) => (i.id === id ? { ...i, ...patch } : i)) }));
  }, []);

  const removeCriterion = useCallback((id: string) => {
    setState((s) => ({ ...s, items: s.items.filter((i) => i.id !== id) }));
  }, []);

  const clear = useCallback(() => setState((s) => ({ ...s, items: [] })), []);
  const setMatch = useCallback((match: CohortMatch) => setState((s) => ({ ...s, match })), []);

  /** The request, in the same shape the agent's cohort calls use, or null when empty. */
  const toCall = useCallback((): AgentCall | null => {
    if (!state.items.length) return null;
    const criteria: CohortCriterion[] = state.items.map((i) => ({
      table: domainOf(i.domainKey)!.table,
      filters: toFilters(i),
      ...(i.exclude && { exclude: true }),
    }));
    const concepts: Record<string, string> = {};
    state.items.forEach((i) => i.concepts.forEach((c) => (concepts[String(c.id)] = c.name)));
    return {
      title: 'Patients matching your cohort',
      type: 'cohort',
      table: 'person',
      view: 'table',
      method: 'POST',
      endpoint: '/api/omop/person/cohort-search',
      query: { page: 1, pageSize: PAGE_SIZE },
      body: { match: state.match, criteria },
      concepts,
    };
  }, [state]);

  return { ...state, setMatch, addCriterion, updateCriterion, removeCriterion, clear, toCall };
}
