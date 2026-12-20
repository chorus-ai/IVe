import type { WidgetDefinition } from '../types';
import PersonDemographicsSettings, { CohortWidgetConfig, requirePerson } from '../person-demographics/settings';
import PersonCardWidget from './index';

const personCard: WidgetDefinition<CohortWidgetConfig> = {
  type: 'person_card',
  label: 'Person Card',
  description: 'Compact OMOP person header: ID, gender, birth year, race, ethnicity, death',
  icon: 'badge',
  category: 'person',
  defaultLayout: { w: 12, h: 'auto' },
  Component: PersonCardWidget,
  Settings: PersonDemographicsSettings,
  validate: requirePerson,
};

export default personCard;
