import React from 'react';
import WidgetFrame from '../WidgetFrame';
import type { WidgetComponentProps, WidgetSettingsProps } from '../types';
import { countCohort } from '../../../api/omop';
import { ConceptSetField, CountsState, emptySet, toCriterion, useCounts, type ConceptSet } from '../concept-set';

export interface ConceptBreakdownConfig {
  set?: ConceptSet;
}

export const MAX_BARS = 8;

/** One bar per chosen concept: how many patients have it (one count each). */
const ConceptBreakdownWidget: React.FC<WidgetComponentProps<ConceptBreakdownConfig>> = ({
  title, config, isEditMode, onRemove, onEdit,
}) => {
  const set = config.set ?? emptySet();
  const concepts = set.concepts.slice(0, MAX_BARS);
  const { counts, error } = useCounts(JSON.stringify(set), () =>
    concepts.map((c) => countCohort([toCriterion({ ...set, concepts: [c] })])),
  );

  const rows = counts ? concepts.map((c, i) => ({ ...c, n: counts[i] })).sort((a, b) => b.n - a.n) : [];
  const max = Math.max(1, ...rows.map((r) => r.n));

  return (
    <WidgetFrame title={title} isEditMode={isEditMode} onRemove={onRemove} onEdit={onEdit}>
      <div className="p-5">
        {!concepts.length ? (
          <p className="text-sm text-slate-500">Choose concepts in this widget’s settings.</p>
        ) : !counts ? (
          <CountsState error={error} />
        ) : (
          <ul className="space-y-2.5">
            {rows.map((r) => (
              <li key={r.id} className="text-sm">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="truncate text-slate-700 dark:text-slate-300" title={r.name}>{r.name}</span>
                  <span className="font-semibold tabular-nums text-slate-900 dark:text-white">{r.n.toLocaleString()}</span>
                </div>
                <div className="mt-1 h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div className="h-full rounded-full bg-primary" style={{ width: `${(r.n / max) * 100}%` }} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </WidgetFrame>
  );
};

export const ConceptBreakdownSettings: React.FC<WidgetSettingsProps<ConceptBreakdownConfig>> = ({ config, onChange }) => (
  <div className="space-y-2">
    <ConceptSetField label="Concepts" value={config.set} onChange={(set) => onChange({ ...config, set })} />
    <p className="text-xs text-slate-500">One bar per concept, up to {MAX_BARS}.</p>
  </div>
);

export default ConceptBreakdownWidget;
