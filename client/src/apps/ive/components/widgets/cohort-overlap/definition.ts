import type { WidgetDefinition } from '../types';
import { CONDITIONS, DRUGS, emptySet, validateSet } from '../concept-set';
import CohortOverlapWidget, { CohortOverlapConfig, CohortOverlapSettings } from './index';

const cohortOverlap: WidgetDefinition<CohortOverlapConfig> = {
  type: 'cohort_overlap',
  label: 'Overlap',
  description: 'Patients with A only, both, and B only (OMOP cohort search)',
  icon: 'join_inner',
  category: 'cohort',
  defaultLayout: { w: 4, h: 'auto' },
  Component: CohortOverlapWidget,
  Settings: CohortOverlapSettings,
  defaults: { a: emptySet(CONDITIONS), b: emptySet(DRUGS) },
  validate: (c) => [...validateSet(c.a, 'A'), ...validateSet(c.b, 'B')],
};

export default cohortOverlap;
