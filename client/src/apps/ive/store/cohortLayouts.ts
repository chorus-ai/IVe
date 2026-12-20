import type { DashboardLayout } from '../components/widgets/types';
import type { ConceptSet } from '../components/widgets/concept-set';

/**
 * Example layouts for the cohort widgets (cohort_count, concept_breakdown,
 * cohort_overlap, cohort_gender). Every number is a cohort-search count, so
 * they work on any OMOP dataset; the concepts are standard OMOP ids that
 * occur in the IVe sample data. A concept missing from a dataset counts 0.
 */

const CONDITION = 'condition_occurrence.condition_concept_id';
const DRUG = 'drug_exposure.drug_concept_id';
const VISIT = 'visit_occurrence.visit_concept_id';

const set = (domainKey: string, concepts: [number, string][]): ConceptSet => ({
  domainKey,
  concepts: concepts.map(([id, name]) => ({ id, name })),
});

/* ── Concept sets ─────────────────────────────────────────────── */

const SEPSIS = set(CONDITION, [
  [132797, 'Sepsis'],
  [37394658, 'Severe sepsis'],
  [196236, 'Septic shock'],
  [4308715, 'Postoperative septic shock'],
  [40493038, 'Sepsis caused by Gram negative bacteria'],
  [40487059, 'Sepsis caused by Staphylococcus'],
  [40487064, 'Sepsis caused by Escherichia coli'],
  [40489908, 'Sepsis caused by Streptococcus'],
]);
const SEPTIC_SHOCK = set(CONDITION, [
  [196236, 'Septic shock'],
  [4308715, 'Postoperative septic shock'],
]);
const NOREPINEPHRINE = set(DRUG, [
  [1321341, 'norepinephrine'],
  [1321363, '4 ML norepinephrine 1 MG/ML Injection'],
  [740243, '250 ML norepinephrine 0.016 MG/ML Injection'],
  [742155, '250 ML norepinephrine 0.064 MG/ML Injection'],
  [40072394, 'norepinephrine Injectable Solution'],
]);
const VASOPRESSIN = set(DRUG, [
  [1507838, 'vasopressin (USP) 20 UNT/ML Injectable Solution'],
  [35202043, '1 ML vasopressin (USP) 20 UNT/ML Injection [Vasostrict]'],
]);
const ANY_VASOPRESSOR = set(DRUG, [
  ...NOREPINEPHRINE.concepts.map((c): [number, string] => [c.id, c.name]),
  ...VASOPRESSIN.concepts.map((c): [number, string] => [c.id, c.name]),
  [42707286, 'phenylephrine hydrochloride 10 MG/ML Injectable Solution'],
  [19076899, 'epinephrine 1 MG/ML Injectable Solution'],
  [35606563, '500 ML dopamine hydrochloride 0.8 MG/ML Injection'],
  [42799685, '250 ML dopamine hydrochloride 3.2 MG/ML Injection'],
]);
// One representative concept per drug, for per-drug bars.
const VASOPRESSOR_BARS = set(DRUG, [
  [1321341, 'norepinephrine'],
  [1321363, '4 ML norepinephrine 1 MG/ML Injection'],
  [1507838, 'vasopressin 20 UNT/ML Injectable Solution'],
  [42707286, 'phenylephrine 10 MG/ML Injectable Solution'],
  [19076899, 'epinephrine 1 MG/ML Injectable Solution'],
  [35606563, '500 ML dopamine 0.8 MG/ML Injection'],
]);
const HEART_FAILURE = set(CONDITION, [
  [316139, 'Heart failure'],
  [319835, 'Congestive heart failure'],
  [444101, 'Hypertensive heart failure'],
  [4229440, 'Chronic congestive heart failure'],
]);
const KIDNEY_INJURY = set(CONDITION, [
  [197320, 'Acute kidney injury'],
  [45757466, 'Acute renal failure due to tubular necrosis'],
  [192359, 'Renal failure syndrome'],
]);
const ATRIAL_FIBRILLATION = set(CONDITION, [
  [313217, 'Atrial fibrillation'],
  [4154290, 'Paroxysmal atrial fibrillation'],
]);
const STROKE = set(CONDITION, [
  [443454, 'Cerebral infarction'],
  [45772786, 'Cerebral infarction due to embolism of middle cerebral artery'],
]);
const COMORBIDITY_BARS = set(CONDITION, [
  [316139, 'Heart failure'],
  [313217, 'Atrial fibrillation'],
  [197320, 'Acute kidney injury'],
  [46271022, 'Chronic kidney disease'],
  [255848, 'Pneumonia'],
  [132797, 'Sepsis'],
  [443454, 'Cerebral infarction'],
  [4270024, 'Acute non-ST segment elevation myocardial infarction'],
]);
const EMERGENCY = set(VISIT, [
  [9203, 'Emergency Room Visit'],
  [262, 'Emergency Room and Inpatient Visit'],
  [8870, 'Emergency Room - Hospital'],
]);
const INPATIENT = set(VISIT, [
  [9201, 'Inpatient Visit'],
  [262, 'Emergency Room and Inpatient Visit'],
  [8717, 'Inpatient Hospital'],
]);
const VISIT_BARS = set(VISIT, [
  [9201, 'Inpatient Visit'],
  [9202, 'Outpatient Visit'],
  [9203, 'Emergency Room Visit'],
  [262, 'Emergency Room and Inpatient Visit'],
  [32036, 'Laboratory Visit'],
  [581458, 'Pharmacy visit'],
]);

/* ── Layouts ──────────────────────────────────────────────────── */

export const COHORT_LAYOUTS: DashboardLayout[] = [
  {
    id: 'l-cohort-sepsis',
    name: 'Cohort: Sepsis Overview',
    tags: ['Cohort', 'Sepsis', 'Cohort Search'],
    date: '2026-10-20',
    widgets: [
      { id: 'cs-count', type: 'cohort_count', title: 'Sepsis', w: 3, h: 'auto', config: { set: SEPSIS } },
      { id: 'cs-shock', type: 'cohort_count', title: 'Septic Shock', w: 3, h: 'auto', config: { set: SEPTIC_SHOCK } },
      { id: 'cs-norepi', type: 'cohort_count', title: 'Received Norepinephrine', w: 3, h: 'auto', config: { set: NOREPINEPHRINE } },
      { id: 'cs-inpatient', type: 'cohort_count', title: 'Inpatient Stays', w: 3, h: 'auto', config: { set: INPATIENT } },
      { id: 'cs-overlap', type: 'cohort_overlap', title: 'Sepsis × Norepinephrine', w: 4, h: 'auto', config: { a: SEPSIS, b: NOREPINEPHRINE } },
      { id: 'cs-gender', type: 'cohort_gender', title: 'Sepsis by Gender', w: 4, h: 'auto', config: { set: SEPSIS } },
      { id: 'cs-types', type: 'concept_breakdown', title: 'Sepsis Diagnoses', w: 4, h: 'auto', config: { set: SEPSIS } },
    ],
  },
  {
    id: 'l-cohort-vasopressors',
    name: 'Cohort: Vasopressor Use',
    tags: ['Cohort', 'Drugs', 'Cohort Search'],
    date: '2026-10-20',
    widgets: [
      { id: 'cv-any', type: 'cohort_count', title: 'Any Vasopressor', w: 4, h: 'auto', config: { set: ANY_VASOPRESSOR } },
      { id: 'cv-bars', type: 'concept_breakdown', title: 'Patients per Vasopressor', w: 8, h: 'auto', config: { set: VASOPRESSOR_BARS } },
      { id: 'cv-ne-vp', type: 'cohort_overlap', title: 'Norepinephrine × Vasopressin', w: 4, h: 'auto', config: { a: NOREPINEPHRINE, b: VASOPRESSIN } },
      { id: 'cv-shock', type: 'cohort_overlap', title: 'Septic Shock × Any Vasopressor', w: 4, h: 'auto', config: { a: SEPTIC_SHOCK, b: ANY_VASOPRESSOR } },
      { id: 'cv-gender', type: 'cohort_gender', title: 'Vasopressor Patients by Gender', w: 4, h: 'auto', config: { set: ANY_VASOPRESSOR } },
    ],
  },
  {
    id: 'l-cohort-comorbidities',
    name: 'Cohort: Cardio-Renal Comorbidities',
    tags: ['Cohort', 'Conditions', 'Cohort Search'],
    date: '2026-10-20',
    widgets: [
      { id: 'cc-bars', type: 'concept_breakdown', title: 'Common Diagnoses', w: 6, h: 'auto', config: { set: COMORBIDITY_BARS } },
      { id: 'cc-hf-aki', type: 'cohort_overlap', title: 'Heart Failure × Acute Kidney Injury', w: 6, h: 'auto', config: { a: HEART_FAILURE, b: KIDNEY_INJURY } },
      { id: 'cc-af', type: 'cohort_count', title: 'Atrial Fibrillation', w: 4, h: 'auto', config: { set: ATRIAL_FIBRILLATION } },
      { id: 'cc-af-stroke', type: 'cohort_overlap', title: 'Atrial Fibrillation × Stroke', w: 4, h: 'auto', config: { a: ATRIAL_FIBRILLATION, b: STROKE } },
      { id: 'cc-hf-gender', type: 'cohort_gender', title: 'Heart Failure by Gender', w: 4, h: 'auto', config: { set: HEART_FAILURE } },
    ],
  },
  {
    id: 'l-cohort-encounters',
    name: 'Cohort: Hospital Encounters',
    tags: ['Cohort', 'Visits', 'Cohort Search'],
    date: '2026-10-20',
    widgets: [
      { id: 'ce-er', type: 'cohort_count', title: 'Emergency Room', w: 3, h: 'auto', config: { set: EMERGENCY } },
      { id: 'ce-ip', type: 'cohort_count', title: 'Inpatient', w: 3, h: 'auto', config: { set: INPATIENT } },
      { id: 'ce-bars', type: 'concept_breakdown', title: 'Patients per Visit Type', w: 6, h: 'auto', config: { set: VISIT_BARS } },
      { id: 'ce-er-ip', type: 'cohort_overlap', title: 'Emergency Room × Inpatient', w: 4, h: 'auto', config: { a: EMERGENCY, b: INPATIENT } },
      { id: 'ce-er-sepsis', type: 'cohort_overlap', title: 'Emergency Room × Sepsis', w: 4, h: 'auto', config: { a: EMERGENCY, b: SEPSIS } },
      { id: 'ce-er-gender', type: 'cohort_gender', title: 'ER Patients by Gender', w: 4, h: 'auto', config: { set: EMERGENCY } },
    ],
  },
];
