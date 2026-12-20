import { getOmopRows, postOmop, type CohortCriterionBody, type OmopTabularResponse } from './omop';
import type { AgentCall, CohortCriterion } from './agent';
import { OMOP_TABLE_CARDS } from '../types';

/**
 * Cohort definitions saved from an agent result or the Cohort Builder.
 *
 * Client-only for now: kept in the ive Redux slice and mirrored to this
 * browser's localStorage, never written to the OMOP database (whose
 * cohort_definition / cohort tables are read-only). A saved cohort stores its
 * request, not its members: the subjects are found by re-running that request
 * through POST /api/omop/person/cohort-search, and shaped like rows of the
 * OMOP `cohort` table so CohortDetail can show them like any other cohort.
 *
 * Each subject's cohort_start_date / cohort_end_date is the cohort's time
 * range — the dates its inclusion criteria filter on (e.g. a condition
 * between 2020-01-01 and 2020-12-31) — so the subject view's timeline opens on
 * the period the cohort was defined over. A side the criteria leave open (no
 * date filter, or only gt / lt) comes from the subject's observation period
 * (earliest start to latest end). Subject widgets such as the events timeline
 * only query inside that window. A subject with no observation period falls
 * back to the save date.
 */

export interface SavedCohort {
  /** `local-<n>`, so it never collides with an OMOP cohort_definition_id. */
  id: string;
  name: string;
  description: string;
  /** The cohort-search body: { match, criteria }. */
  body: { match: 'all' | 'any'; criteria: CohortCriterionBody[] };
  /** concept_id → concept_name for the ids in body. */
  concepts: Record<string, string>;
  /** YYYY-MM-DD. */
  savedAt: string;
  /**
   * The period the criteria's date filters cover, YYYY-MM-DD; a null side is
   * open. Recorded at save; cohorts saved before it existed derive it from body.
   */
  timeRange?: CohortTimeRange;
}

export interface CohortTimeRange {
  start: string | null;
  end: string | null;
}

export const LOCAL_COHORT_PREFIX = 'local-';
export const isLocalCohortId = (id: string | number | undefined) =>
  typeof id === 'string' && id.startsWith(LOCAL_COHORT_PREFIX);

const COHORT_SEARCH = '/api/omop/person/cohort-search';
const STORAGE_KEY = 'ive.savedCohorts.v1';

/* ─────── Storage ─────── */

export const readSavedCohorts = (): SavedCohort[] => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
};

export const writeSavedCohorts = (list: SavedCohort[]) => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  } catch {
    /* storage unavailable: the list still lives in Redux for this session */
  }
};

/* ─────── From an agent request ─────── */

/** Tables a cohort criterion can use: person, or any table with person_id (as the server allows). */
const COHORT_TABLES = new Set(
  OMOP_TABLE_CARDS.filter((c) => c.key === 'person' || (c.columns ?? []).includes('person_id')).map((c) => c.key as string),
);

/** The cohort-search body for a call, or null when its table can't define a cohort. */
export const cohortBodyOf = (call: AgentCall): SavedCohort['body'] | null => {
  if (call.type === 'cohort') {
    const criteria = (call.body.criteria as CohortCriterion[]) || [];
    return { match: call.body.match === 'any' ? 'any' : 'all', criteria };
  }
  if (!COHORT_TABLES.has(call.table)) return null;
  return { match: 'all', criteria: [{ table: call.table, filters: call.body }] };
};

/* ─────── Time range from date filters ─────── */

const DATE_RE = /^\d{4}-\d{2}-\d{2}/;
const asDay = (v: unknown) => (typeof v === 'string' && DATE_RE.test(v) ? v.slice(0, 10) : null);
const isDateColumn = (key: string) => key.endsWith('_date') || key.endsWith('_datetime');

/**
 * [start, end] one date filter covers, a null side open; null when the value
 * isn't a date filter. Forms as the agent validator allows them (agentTools.js):
 * "YYYY-MM-DD", or { gt | lt | eq: date, between: [date, date] }.
 */
const filterRange = (value: unknown): [string | null, string | null] | null => {
  const day = asDay(value);
  if (day) return [day, day];
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (Array.isArray(v.between) && v.between.length === 2) {
    const [a, b] = v.between.map(asDay);
    if (a && b) return a <= b ? [a, b] : [b, a];
  }
  const eq = asDay(v.eq);
  if (eq) return [eq, eq];
  const gt = asDay(v.gt);
  const lt = asDay(v.lt);
  return gt || lt ? [gt, lt] : null;
};

/**
 * The period a cohort's inclusion criteria filter on: the span across every
 * date filter (a condition in 2020 and a drug in 2021 → 2020 → 2021). A side
 * any of them leaves open stays open. Exclusions don't frame the cohort.
 * Null when no inclusion criterion filters on a date.
 */
export const timeRangeOf = (body: SavedCohort['body']): CohortTimeRange | null => {
  let start: string | null | undefined;
  let end: string | null | undefined;
  for (const c of body.criteria) {
    if (c.exclude) continue;
    for (const [key, value] of Object.entries(c.filters || {})) {
      if (!isDateColumn(key)) continue;
      const r = filterRange(value);
      if (!r) continue;
      // undefined = no filter seen yet; null = open on that side.
      start = start === undefined ? r[0] : start === null || r[0] === null ? null : r[0] < start ? r[0] : start;
      end = end === undefined ? r[1] : end === null || r[1] === null ? null : r[1] > end ? r[1] : end;
    }
  }
  if (start === undefined && end === undefined) return null;
  return { start: start ?? null, end: end ?? null };
};

const today = () => new Date().toISOString().slice(0, 10);

export const makeSavedCohort = (call: AgentCall, name: string, description = ''): SavedCohort | null => {
  const body = cohortBodyOf(call);
  if (!body) return null;
  return {
    id: `${LOCAL_COHORT_PREFIX}${Date.now()}`,
    name: name.trim() || call.title,
    description: description.trim(),
    body,
    concepts: call.concepts,
    savedAt: today(),
    timeRange: timeRangeOf(body) ?? undefined,
  };
};

/* ─────── Members, shaped as OMOP `cohort` rows ─────── */

export const COHORT_HEADER = ['cohort_definition_id', 'subject_id', 'cohort_start_date', 'cohort_end_date'];

/**
 * Page size for the observation-period lookup: the search validator's maximum
 * (MAX_PAGE_SIZE in omop-search-validator.js). It covers one page of subjects
 * (PAGE_SIZE 20 in CohortDetail) with room for several periods each; an
 * unbounded pageSize=0 is refused for a list of person_ids.
 */
const PERIOD_PAGE_SIZE = 200;

/** person_id → [earliest observation start, latest observation end], one request for a page of subjects. */
const observationWindows = async (personIds: unknown[]) => {
  const windows = new Map<string, [string, string]>();
  if (!personIds.length) return windows;
  const res = await getOmopRows(
    'observation_period',
    { page: 1, pageSize: PERIOD_PAGE_SIZE },
    { person_id: personIds.map(Number) },
  );
  const pid = res.header.indexOf('person_id');
  const start = res.header.indexOf('observation_period_start_date');
  const end = res.header.indexOf('observation_period_end_date');
  for (const row of res.rows) {
    const key = String(row[pid]);
    const s = String(row[start]).slice(0, 10);
    const e = String(row[end]).slice(0, 10);
    const prev = windows.get(key);
    windows.set(key, prev ? [s < prev[0] ? s : prev[0], e > prev[1] ? e : prev[1]] : [s, e]);
  }
  return windows;
};

const asCohortRows = async (cohort: SavedCohort, res: OmopTabularResponse): Promise<unknown[][]> => {
  const idx = res.header.indexOf('person_id');
  const ids = res.rows.map((r) => r[idx]);
  // A failed lookup still lists the subjects, just with the save-date window.
  const windows = await observationWindows(ids).catch((e: Error) => {
    console.warn('[ive] observation_period lookup failed; using the save date as the cohort window:', e.message);
    return new Map<string, [string, string]>();
  });
  const range = cohort.timeRange ?? timeRangeOf(cohort.body);
  return ids.map((id) => {
    const [obsStart, obsEnd] = windows.get(String(id)) ?? [cohort.savedAt, cohort.savedAt];
    let start = range?.start ?? obsStart;
    let end = range?.end ?? obsEnd;
    // One open side filled from the observation period can land on the wrong
    // side of the other (a gt after the period ended): keep the range's date.
    if (start > end) {
      if (range?.start && !range.end) end = start;
      else if (range?.end && !range.start) start = end;
      else [start, end] = [obsStart, obsEnd];
    }
    return [cohort.id, id, start, end];
  });
};

/** One page of members. */
export const getSavedCohortRows = async (cohort: SavedCohort, page: number, pageSize: number) => {
  const res = await postOmop<OmopTabularResponse>(COHORT_SEARCH, { page, pageSize }, cohort.body);
  return { header: COHORT_HEADER, rows: await asCohortRows(cohort, res) };
};

export const countSavedCohort = (cohort: SavedCohort) =>
  postOmop<OmopTabularResponse>(COHORT_SEARCH, { countOnly: 'true' }, cohort.body).then((r) => r.count ?? 0);

/**
 * Whether one subject is a member, as a `cohort` row (or none). The body can't
 * nest, so "(A or B) and person_id = x" is asked as one query per inclusion
 * criterion, each with the subject filter and every exclusion; any hit is a
 * member.
 */
export const findSavedCohortSubject = async (cohort: SavedCohort, subjectId: string) => {
  const { criteria, match } = cohort.body;
  const subject: CohortCriterionBody = { table: 'person', filters: { person_id: [Number(subjectId)] } };
  const exclusions = criteria.filter((c) => c.exclude);
  const inclusions = criteria.filter((c) => !c.exclude);
  const groups = match === 'any' && inclusions.length > 1 ? inclusions.map((c) => [c]) : [inclusions];

  for (const group of groups) {
    const res = await postOmop<OmopTabularResponse>(
      COHORT_SEARCH,
      { page: 1, pageSize: 1 },
      { match: 'all', criteria: [...group, subject, ...exclusions] },
    );
    if (res.rows.length) return { header: COHORT_HEADER, rows: await asCohortRows(cohort, res) };
  }
  return { header: COHORT_HEADER, rows: [] as unknown[][] };
};
