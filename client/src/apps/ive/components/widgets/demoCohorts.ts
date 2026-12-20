/**
 * Cohorts that show demo (mock) imaging and waveform data where real data is
 * missing. Every other cohort — and any view outside a cohort, such as a visit
 * or the Workspace — shows only real data.
 */
export const DEMO_COHORT_IDS = new Set(['3', '5']);

export const isDemoCohort = (cohortDefinitionId?: string | number | null) =>
  cohortDefinitionId != null && DEMO_COHORT_IDS.has(String(cohortDefinitionId));
