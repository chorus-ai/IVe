import React from 'react';
import WidgetFrame from '../WidgetFrame';
import type { WidgetComponentProps, WidgetSettingsProps } from '../types';
import { countCohort, getOmopCount } from '../../../api/omop';
import { ConceptSetField, CountsState, emptySet, setLabel, toCriterion, useCounts, type ConceptSet } from '../concept-set';

export interface CohortCountConfig {
  set?: ConceptSet;
}

/** How many patients have any of the chosen concepts, and their share of all patients. */
const CohortCountWidget: React.FC<WidgetComponentProps<CohortCountConfig>> = ({
  title, config, isEditMode, onRemove, onEdit,
}) => {
  const set = config.set ?? emptySet();
  const { counts, error } = useCounts(JSON.stringify(set), () => [
    countCohort([toCriterion(set)]),
    getOmopCount('person'),
  ]);
  const [n, total] = counts ?? [];

  return (
    <WidgetFrame title={title} isEditMode={isEditMode} onRemove={onRemove} onEdit={onEdit}>
      <div className="p-5">
        {!counts ? (
          <CountsState error={error} />
        ) : (
          <>
            <p className="text-4xl font-bold text-slate-900 dark:text-white tabular-nums">
              {n.toLocaleString()}
              <span className="ml-2 text-sm font-medium text-slate-500">patients</span>
            </p>
            <p className="mt-1 text-sm text-slate-500">
              with {setLabel(set)}
              {total > 0 && ` · ${Math.round((n / total) * 100)}% of ${total.toLocaleString()}`}
            </p>
          </>
        )}
      </div>
    </WidgetFrame>
  );
};

export const CohortCountSettings: React.FC<WidgetSettingsProps<CohortCountConfig>> = ({ config, onChange }) => (
  <ConceptSetField label="Patients with" value={config.set} onChange={(set) => onChange({ ...config, set })} />
);

export default CohortCountWidget;
