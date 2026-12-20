import type { WidgetDefinition } from '../types';
import { emptySet, validateSet } from '../concept-set';
import ConceptBreakdownWidget, { ConceptBreakdownConfig, ConceptBreakdownSettings, MAX_BARS } from './index';

const conceptBreakdown: WidgetDefinition<ConceptBreakdownConfig> = {
  type: 'concept_breakdown',
  label: 'Concept Breakdown',
  description: 'Patients per concept, as bars (OMOP cohort search)',
  icon: 'bar_chart',
  category: 'cohort',
  defaultLayout: { w: 4, h: 'auto' },
  Component: ConceptBreakdownWidget,
  Settings: ConceptBreakdownSettings,
  defaults: { set: emptySet() },
  validate: (c) => [
    ...validateSet(c.set),
    ...(c.set?.concepts.length ? [] : ['Choose at least one concept.']),
    ...((c.set?.concepts.length ?? 0) > MAX_BARS ? [`Choose at most ${MAX_BARS} concepts.`] : []),
  ],
};

export default conceptBreakdown;
