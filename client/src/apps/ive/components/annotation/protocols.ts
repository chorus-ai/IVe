/**
 * Clinical annotation protocols for OMOP subject review. IVe owns this
 * catalog so the cohort annotation drawer works in builds without CADA+
 * (the IVe and CHoRUS downstreams). CADA+ seeds the same forms into its
 * Form Builder store from here (cadaPlus/mock.ts), and where the cadaPlus
 * slice exists the drawer reads the live forms from it instead.
 */

export type ProtocolFieldType =
  | 'text' | 'choice' | 'checklist' | 'date' | 'numeric'
  // A choice whose options are ordered low → high (severity, quality ratings).
  | 'scale'
  // A number picked on a range (min..max by step), e.g. pain 0–10.
  | 'slider'
  // Imaging/coding inputs; the IVe drawer captures these as free text.
  | 'dicom_marker' | 'anatomy_tag' | 'vitals_region' | 'code_search';

export interface ProtocolField {
  id: number;
  label: string;
  type: ProtocolFieldType;
  required: boolean;
  badge: string;
  hint?: string;
  options?: string[];
  unit?: string;
  /** slider only; defaults 0, 10, 1. */
  min?: number;
  max?: number;
  step?: number;
  /**
   * How the options are shown; presentation only, the answer is unchanged.
   * choice: buttons (default) | radio | dropdown — one answer.
   * checklist: checkbox (default) | buttons | dropdown — several answers.
   */
  display?: OptionDisplay;
}

export type OptionDisplay = 'buttons' | 'radio' | 'checkbox' | 'dropdown';

export interface Protocol {
  id: string;
  name: string;
  description: string;
  project: string;
  version: string;
  updated: string;
  fields: ProtocolField[];
}

/**
 * Every CADA+ form except the diet-photo one (FRM-1650, image-only, not a
 * subject-review protocol). The clinical OMOP protocols come first.
 */
export const BUILT_IN_PROTOCOLS: Protocol[] = [
  {
    id: 'FRM-1804',
    name: 'Sepsis-3 Protocol Checklist',
    description: 'SOFA score deltas, suspected infection window, culture orders.',
    project: 'Sepsis Adjudication (OMOP)',
    version: 'v1.3.0',
    updated: '2026-07-15',
    fields: [
      { id: 101, label: "Suspected Infection Window", type: "date", required: true, badge: "DATE", hint: "Date the infection was first suspected." },
      { id: 102, label: "SOFA Score Delta", type: "numeric", required: true, badge: "NUMERIC", unit: "points" },
      { id: 103, label: "Culture Ordered", type: "choice", required: true, badge: "CHOICE", options: ["Yes", "No", "Unknown"] },
      { id: 104, label: "Organ Support", type: "checklist", required: false, badge: "CHECKLIST", options: ["Vasopressors", "Mechanical Ventilation", "Renal Replacement"] },
      { id: 105, label: "Clinical Notes", type: "text", required: false, badge: "TEXT", hint: "Context for the Sepsis-3 determination..." },
    ],
  },
  {
    // KDIGO 2012 AKI definition and staging.
    id: 'FRM-1912',
    name: 'AKI (KDIGO) Protocol Checklist',
    description: 'Creatinine rise, urine output, KDIGO stage and likely etiology.',
    project: 'Acute Kidney Injury Adjudication (OMOP)',
    version: 'v1.0.0',
    updated: '2026-10-20',
    fields: [
      { id: 151, label: "Baseline Creatinine", type: "numeric", required: true, badge: "NUMERIC", unit: "mg/dL", hint: "Lowest value in the prior 7 days, or the last outpatient value." },
      { id: 152, label: "Peak Creatinine", type: "numeric", required: true, badge: "NUMERIC", unit: "mg/dL" },
      { id: 153, label: "KDIGO Criteria Met", type: "checklist", required: true, badge: "CHECKLIST", options: ["Creatinine rise ≥ 0.3 mg/dL within 48 h", "Creatinine ≥ 1.5× baseline within 7 days", "Urine output < 0.5 mL/kg/h for 6 h", "None met"] },
      { id: 154, label: "KDIGO Stage", type: "choice", required: true, badge: "CHOICE", options: ["No AKI", "Stage 1", "Stage 2", "Stage 3", "Cannot determine"], hint: "Stage 1: 1.5–1.9× · Stage 2: 2.0–2.9× · Stage 3: ≥ 3×, creatinine ≥ 4.0 or RRT." },
      { id: 155, label: "AKI Onset", type: "date", required: false, badge: "DATE", hint: "Date the first KDIGO criterion was met." },
      { id: 156, label: "Likely Etiology", type: "choice", required: false, badge: "CHOICE", options: ["Prerenal / hypoperfusion", "Septic", "Nephrotoxic", "Contrast-associated", "Obstructive", "Intrinsic / ATN", "Unknown"] },
      { id: 157, label: "Renal Replacement Therapy", type: "choice", required: true, badge: "CHOICE", options: ["Yes", "No", "Unknown"] },
      { id: 158, label: "Clinical Notes", type: "text", required: false, badge: "TEXT", hint: "Creatinine trend, nephrotoxins, urine output context..." },
    ],
  },
  {
    // In-hospital cardiac arrest, Utstein-style core elements.
    id: 'FRM-1913',
    name: 'Code Blue Event Review',
    description: 'In-hospital cardiac arrest: initial rhythm, CPR and shock timing, ROSC and outcome (Utstein-style).',
    project: 'Code Blue Review (OMOP)',
    version: 'v1.0.0',
    updated: '2026-10-20',
    fields: [
      { id: 161, label: "Event Confirmed", type: "choice", required: true, badge: "CHOICE", options: ["Cardiac arrest", "Respiratory arrest only", "Rapid response / no arrest", "Not an event"] },
      { id: 162, label: "Event Date", type: "date", required: true, badge: "DATE" },
      { id: 163, label: "Location", type: "choice", required: false, badge: "CHOICE", options: ["ICU", "Ward", "Emergency department", "Procedural area", "Other"] },
      { id: 164, label: "Initial Rhythm", type: "choice", required: true, badge: "CHOICE", options: ["VF", "Pulseless VT", "PEA", "Asystole", "Unknown"] },
      { id: 165, label: "Time to CPR", type: "numeric", required: false, badge: "NUMERIC", unit: "min" },
      { id: 166, label: "Time to First Shock", type: "numeric", required: false, badge: "NUMERIC", unit: "min", hint: "Shockable rhythms only." },
      { id: 167, label: "Interventions", type: "checklist", required: false, badge: "CHECKLIST", options: ["Epinephrine", "Amiodarone / lidocaine", "Intubation", "Defibrillation", "ECMO / ECPR"] },
      { id: 168, label: "ROSC", type: "choice", required: true, badge: "CHOICE", options: ["Sustained (> 20 min)", "Transient", "None"] },
      { id: 169, label: "Outcome", type: "choice", required: true, badge: "CHOICE", options: ["Survived to discharge", "Died in hospital", "Unknown"] },
      { id: 170, label: "Clinical Notes", type: "text", required: false, badge: "TEXT", hint: "Precipitating cause, preceding vitals, documentation gaps..." },
    ],
  },
  {
    id: 'FRM-2101',
    name: 'Cardiothoracic Physical Exam',
    description: 'Multi-modal data collection for heart and lung clinical projects.',
    project: 'CardioSync 2024',
    version: 'v2.1.0',
    updated: '2026-07-19',
    fields: [
      { id: 1, label: "Systolic Blood Pressure", type: "numeric", required: true, badge: "NUMERIC", unit: "mmHg" },
      { id: 2, label: "Region Identification", type: "anatomy_tag", required: true, badge: "ANATOMY MAP", hint: "Tag the primary and secondary regions of interest." },
      { id: 3, label: "Primary Observation", type: "choice", required: true, badge: "CHOICE", options: ["Vascular Abnormality", "Mass Effect", "Normal Project", "Hemorrhage"] },
      { id: 4, label: "Severity Level", type: "scale", required: true, badge: "SCALE", options: ["None", "Mild", "Moderate", "Severe"] },
      { id: 5, label: "Detailed Observations", type: "text", required: false, badge: "TEXT", hint: "Enter specific clinical notes..." },
      { id: 6, label: "ICD-10 / SNOMED Codes", type: "code_search", required: true, badge: "CODE SEARCH", hint: "Search codes (e.g. G44.1)..." },
    ],
  },
  {
    id: 'FRM-1722',
    name: 'PHI De-identification Review',
    description: 'Accept/dismiss model-suggested PHI spans with category tags.',
    project: 'Clinical Note De-identification',
    version: 'v1.0.2',
    updated: '2026-07-11',
    fields: [
      { id: 111, label: "PHI Category", type: "choice", required: true, badge: "CHOICE", options: ["Name", "Date", "MRN", "Location", "Other"] },
      { id: 112, label: "Reviewer Confidence", type: "numeric", required: true, badge: "NUMERIC", unit: "%" },
      { id: 113, label: "Comments", type: "text", required: false, badge: "TEXT", hint: "Why was the model suggestion accepted or dismissed?" },
    ],
  },
  {
    id: 'FRM-1544',
    name: 'Consent Entity Spans',
    description: 'Span labels for consent clauses in discharge summaries.',
    project: 'Patient Consent NLP',
    version: 'v1.1.0',
    updated: '2026-06-30',
    fields: [
      { id: 131, label: "Consent Type", type: "choice", required: true, badge: "CHOICE", options: ["General research", "Genetic", "Data sharing", "Withdrawal"] },
      { id: 132, label: "Clauses Present", type: "checklist", required: false, badge: "CHECKLIST", options: ["Duration", "Revocation", "Third-party access"] },
      { id: 133, label: "Notes", type: "text", required: false, badge: "TEXT", hint: "Ambiguities in the consent language..." },
    ],
  },
  {
    id: 'FRM-1201',
    name: 'Lobe Segmentation Report',
    description: 'Anatomy tags and volumetrics for neuro MRI segmentation.',
    project: 'NeuroPath v2',
    version: 'v0.9.0',
    updated: '2026-05-22',
    fields: [
      { id: 141, label: "Lobe", type: "choice", required: true, badge: "CHOICE", options: ["Frontal", "Parietal", "Temporal", "Occipital"] },
      { id: 142, label: "Volume", type: "numeric", required: true, badge: "NUMERIC", unit: "cc" },
      { id: 143, label: "Study Date", type: "date", required: false, badge: "DATE" },
    ],
  },
];
