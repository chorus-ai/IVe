import React from 'react';
import WidgetFrame from '../WidgetFrame';
import type { WidgetComponentProps, WidgetSettingsProps } from '../types';
import { countCohort } from '../../../api/omop';
import {
  CONDITIONS, DRUGS, ConceptSetField, CountsState, emptySet, setLabel, toCriterion, useCounts, type ConceptSet,
} from '../concept-set';

export interface CohortOverlapConfig {
  a?: ConceptSet;
  b?: ConceptSet;
}

/** Patients with A only, both, and B only: three cohort-search counts. */
const CohortOverlapWidget: React.FC<WidgetComponentProps<CohortOverlapConfig>> = ({
  title, config, isEditMode, onRemove, onEdit,
}) => {
  const a = config.a ?? emptySet(CONDITIONS);
  const b = config.b ?? emptySet(DRUGS);
  const { counts, error } = useCounts(JSON.stringify([a, b]), () => [
    countCohort([toCriterion(a), toCriterion(b, true)]),
    countCohort([toCriterion(a), toCriterion(b)]),
    countCohort([toCriterion(b), toCriterion(a, true)]),
  ]);

  const rows = counts
    ? [
        { label: `${setLabel(a)} only`, n: counts[0], cls: 'bg-primary' },
        { label: 'Both', n: counts[1], cls: 'bg-violet-500' },
        { label: `${setLabel(b)} only`, n: counts[2], cls: 'bg-amber-500' },
      ]
    : [];
  const total = rows.reduce((s, r) => s + r.n, 0);

  return (
    <WidgetFrame title={title} isEditMode={isEditMode} onRemove={onRemove} onEdit={onEdit}>
      <div className="p-5">
        {!counts ? (
          <CountsState error={error} />
        ) : (
          <>
            <div className="flex h-3 rounded-full overflow-hidden bg-slate-100 dark:bg-slate-800">
              {total > 0 && rows.map((r) => <div key={r.label} className={r.cls} style={{ width: `${(r.n / total) * 100}%` }} />)}
            </div>
            <ul className="mt-4 space-y-2">
              {rows.map((r) => (
                <li key={r.label} className="flex items-center gap-2 text-sm">
                  <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${r.cls}`} />
                  <span className="truncate text-slate-700 dark:text-slate-300" title={r.label}>{r.label}</span>
                  <span className="ml-auto font-semibold tabular-nums text-slate-900 dark:text-white">{r.n.toLocaleString()}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </WidgetFrame>
  );
};

export const CohortOverlapSettings: React.FC<WidgetSettingsProps<CohortOverlapConfig>> = ({ config, onChange }) => (
  <div className="space-y-5">
    <ConceptSetField label="A" value={config.a} onChange={(a) => onChange({ ...config, a })} />
    <ConceptSetField label="B" value={config.b} onChange={(b) => onChange({ ...config, b })} />
  </div>
);

export default CohortOverlapWidget;
