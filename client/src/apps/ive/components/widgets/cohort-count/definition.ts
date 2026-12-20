import type { WidgetDefinition } from '../types';
import { emptySet, validateSet } from '../concept-set';
import CohortCountWidget, { CohortCountConfig, CohortCountSettings } from './index';

const cohortCount: WidgetDefinition<CohortCountConfig> = {
  type: 'cohort_count',
  label: 'Patient Count',
  description: 'Patients with any of the chosen concepts (OMOP cohort search)',
  icon: 'tag',
  category: 'cohort',
  defaultLayout: { w: 3, h: 'auto' },
  Component: CohortCountWidget,
  Settings: CohortCountSettings,
  defaults: { set: emptySet() },
  validate: (c) => validateSet(c.set),
};

export default cohortCount;
