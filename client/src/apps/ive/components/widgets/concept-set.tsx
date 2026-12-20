import React, { useEffect, useState } from 'react';
import ConceptPicker from '../ConceptPicker';
import { COHORT_DOMAINS, domainOf, type PickedConcept } from '../../hooks/useCohortBuilder';
import type { CohortCriterionBody } from '../../api/omop';

/**
 * Shared pieces for the cohort widgets (cohort_count, concept_breakdown,
 * cohort_overlap, cohort_gender): a "concept set" is one domain plus the
 * concepts chosen in it, the same unit as one Build-a-cohort criterion, and
 * every number these widgets show is a cohort-search count.
 */

export interface ConceptSet {
  domainKey: string;
  concepts: PickedConcept[];
}

export const CONDITIONS = 'condition_occurrence.condition_concept_id';
export const DRUGS = 'drug_exposure.drug_concept_id';
export const emptySet = (domainKey = CONDITIONS): ConceptSet => ({ domainKey, concepts: [] });

/** The cohort-search criterion for a set: patients with any of its concepts (none = any record). */
export const toCriterion = (set: ConceptSet, exclude = false): CohortCriterionBody => {
  const d = domainOf(set.domainKey)!;
  return {
    table: d.table,
    filters: set.concepts.length ? { [d.conceptColumn]: set.concepts.map((c) => c.id) } : {},
    ...(exclude && { exclude: true }),
  };
};

/** Short label: "sepsis", "sepsis +2", or "any condition". */
export const setLabel = (set: ConceptSet) => {
  const [first, ...rest] = set.concepts;
  if (!first) return `any ${(domainOf(set.domainKey)?.label ?? 'record').toLowerCase()}`;
  return rest.length ? `${first.name} +${rest.length}` : first.name;
};

export const validateSet = (set: ConceptSet | undefined, name = 'Concepts'): string[] =>
  set && domainOf(set.domainKey) ? [] : [`${name}: choose a domain.`];

/**
 * Runs a list of count requests whenever `key` changes. Resolves to the
 * counts in order, or an error message.
 */
export function useCounts(key: string, requests: () => Promise<number>[]) {
  const [counts, setCounts] = useState<number[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setCounts(null);
    setError(null);
    Promise.all(requests())
      .then((c) => !cancelled && setCounts(c))
      .catch((err: unknown) => !cancelled && setError(err instanceof Error ? err.message : 'Request failed'));
    return () => {
      cancelled = true;
    };
    // `key` stands for everything `requests` reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return { counts, error };
}

/** Loading / error states shared by the cohort widgets. */
export const CountsState: React.FC<{ error: string | null }> = ({ error }) =>
  error ? (
    <p className="text-sm text-rose-600 dark:text-rose-400">{error}</p>
  ) : (
    <p className="text-sm text-slate-400 animate-pulse">Counting…</p>
  );

const labelCls = 'text-xs font-bold text-slate-500 uppercase tracking-wider mb-1';

/** Settings field: a domain select and the concept picker for that domain. */
export const ConceptSetField: React.FC<{
  label: string;
  value: ConceptSet | undefined;
  onChange: (next: ConceptSet) => void;
}> = ({ label, value, onChange }) => {
  const set = value && domainOf(value.domainKey) ? value : emptySet();
  const domain = domainOf(set.domainKey)!;
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <label className={labelCls}>{label}</label>
        <select
          value={set.domainKey}
          onChange={(e) => onChange({ domainKey: e.target.value, concepts: [] })}
          className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2 py-1 text-sm"
        >
          {COHORT_DOMAINS.map((d) => (
            <option key={d.key} value={d.key}>
              {d.label}
            </option>
          ))}
        </select>
      </div>
      <ConceptPicker domain={domain} value={set.concepts} onChange={(concepts) => onChange({ ...set, concepts })} />
    </div>
  );
};
