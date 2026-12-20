import type { WidgetDefinition } from '../types';
import { emptySet, validateSet } from '../concept-set';
import CohortGenderWidget, { CohortGenderConfig, CohortGenderSettings } from './index';

const cohortGender: WidgetDefinition<CohortGenderConfig> = {
  type: 'cohort_gender',
  label: 'Cohort Gender Split',
  description: 'Female / male split of patients with the chosen concepts (OMOP cohort search)',
  icon: 'wc',
  category: 'cohort',
  defaultLayout: { w: 4, h: 'auto' },
  Component: CohortGenderWidget,
  Settings: CohortGenderSettings,
  defaults: { set: emptySet() },
  validate: (c) => validateSet(c.set),
};

export default cohortGender;
