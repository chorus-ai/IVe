import React from 'react';
import WidgetFrame from '../WidgetFrame';
import type { WidgetComponentProps, WidgetSettingsProps } from '../types';
import { countCohort } from '../../../api/omop';
import { ConceptSetField, CountsState, emptySet, setLabel, toCriterion, useCounts, type ConceptSet } from '../concept-set';

export interface CohortGenderConfig {
  set?: ConceptSet;
}

// OMOP standard gender concepts.
const FEMALE = 8532;
const MALE = 8507;
const gender = (id: number) => ({ table: 'person', filters: { gender_concept_id: [id] } });

/** Female / male split of the patients with any of the chosen concepts. */
const CohortGenderWidget: React.FC<WidgetComponentProps<CohortGenderConfig>> = ({
  title, config, isEditMode, onRemove, onEdit,
}) => {
  const set = config.set ?? emptySet();
  const { counts, error } = useCounts(JSON.stringify(set), () => [
    countCohort([toCriterion(set)]),
    countCohort([toCriterion(set), gender(FEMALE)]),
    countCohort([toCriterion(set), gender(MALE)]),
  ]);

  const [total = 0, female = 0, male = 0] = counts ?? [];
  const pct = (n: number) => (total ? Math.round((n / total) * 100) : 0);
  const parts = [
    { label: 'Female', n: female, cls: 'bg-primary' },
    { label: 'Male', n: male, cls: 'bg-sky-300 dark:bg-sky-400' },
    { label: 'Other / unknown', n: Math.max(total - female - male, 0), cls: 'bg-slate-300 dark:bg-slate-600' },
  ].filter((p) => p.n > 0);

  return (
    <WidgetFrame title={title} isEditMode={isEditMode} onRemove={onRemove} onEdit={onEdit}>
      <div className="p-5">
        {!counts ? (
          <CountsState error={error} />
        ) : (
          <>
            <p className="text-3xl font-bold text-slate-900 dark:text-white tabular-nums">
              {total.toLocaleString()}
              <span className="ml-2 text-sm font-medium text-slate-500">patients with {setLabel(set)}</span>
            </p>
            <div className="mt-4 flex h-3 rounded-full overflow-hidden bg-slate-100 dark:bg-slate-800">
              {parts.map((p) => (
                <div key={p.label} className={p.cls} style={{ width: `${pct(p.n)}%` }} />
              ))}
            </div>
            <ul className="mt-3 space-y-1.5">
              {parts.map((p) => (
                <li key={p.label} className="flex items-center gap-2 text-sm">
                  <span className={`h-2.5 w-2.5 rounded-full ${p.cls}`} />
                  <span className="text-slate-700 dark:text-slate-300">{p.label}</span>
                  <span className="ml-auto font-semibold tabular-nums text-slate-900 dark:text-white">{pct(p.n)}%</span>
                  <span className="w-12 text-right tabular-nums text-slate-500">{p.n.toLocaleString()}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </WidgetFrame>
  );
};

export const CohortGenderSettings: React.FC<WidgetSettingsProps<CohortGenderConfig>> = ({ config, onChange }) => (
  <ConceptSetField label="Patients with" value={config.set} onChange={(set) => onChange({ ...config, set })} />
);

export default CohortGenderWidget;
