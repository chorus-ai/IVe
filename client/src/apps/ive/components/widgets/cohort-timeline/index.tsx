import React, { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import * as echarts from 'echarts/core';
import {
  TooltipComponent,
  GridComponent,
  DataZoomComponent,
} from 'echarts/components';
import { CustomChart } from 'echarts/charts';
import { CanvasRenderer } from 'echarts/renderers';

import { getOmopCount, getOmopRows as realGetOmopRows, type OmopTabularResponse } from '../../../api/omop';
import { listWaveformRecords, type WaveformRecord } from '../../../api/waveformIndex';
import { loadConcept } from '../../../api/concepts';
import { useAppDispatch, useAppSelector } from '../../../../../hooks/redux';
import WidgetFrame from '../WidgetFrame';
import { WaveformPanel } from '../waveform';
import { Popup } from '../../ui/Popup';
import StudyPopup from './StudyPopup';
import type { WidgetComponentProps } from '../types';
import { isDemoCohort } from '../demoCohorts';
import { usePersonVisits } from '../../../hooks/usePersonVisits';
import {
  CohortWidgetConfig,
  DEFAULT_END_DATE,
  DEFAULT_START_DATE,
  personOf,
} from './settings';
import { createCoverage, dayOf, isoOfDay, OPEN_MAX, OPEN_MIN, type DaySpan } from './coverage';

echarts.use([TooltipComponent, GridComponent, DataZoomComponent, CustomChart, CanvasRenderer]);

const USE_MOCK = false;

const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;

/*
 * Viewport loading (person scope). Only the days in view are fetched, plus a
 * margin each side so a short pan already has its events; days already loaded
 * are never asked again (coverage.ts).
 */
/** Margin loaded each side of the viewport, as a fraction of its width. */
const VIEWPORT_MARGIN = 0.5;
/** Wait this long after the slider / wheel / drag stops before fetching. */
const VIEWPORT_DEBOUNCE_MS = 300;
/**
 * countOnly guard. Every range is counted first. Up to MAX_EVENTS_PER_FETCH
 * rows load in one request; a denser range is split in half (and again) until
 * each piece fits, so a busy category still fills in. Over
 * MAX_EVENTS_PER_RANGE nothing loads for that range and the chart says to
 * zoom in, so a zoomed-out view never pulls a patient's whole record.
 */
const MAX_EVENTS_PER_FETCH = 2000;
const MAX_EVENTS_PER_RANGE = 10000;
/**
 * Memory cap. Loaded events are kept, so panning back costs nothing, until
 * there are more than this; then, when the view settles, events further than
 * KEEP_VIEW_WIDTHS view-widths from it are dropped and their days forgotten
 * (fetched again only if the view returns there).
 */
const MAX_KEPT_EVENTS = 15000;
const KEEP_VIEW_WIDTHS = 1;

const pad2 = (n: number) => String(n).padStart(2, '0');
/** Slider handle label: the date and hour each end of the window sits at. */
const fmtSliderLabel = (t: number) => {
  const d = new Date(t);
  return `${d.getMonth() + 1}/${d.getDate()} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
};
const ROW_HEIGHT = 36;
const GRID_TOP = 16;
const GRID_LEFT = 170;

/** Longest concept name shown on an expanded row before it is cut with "…" (hover shows it whole). */
const CONCEPT_LABEL_MAX = 24;
/** A concept name for the y-axis: no ECharts rich-text syntax ({ } |), cut to fit. */
const conceptLabel = (name: string) => {
  const clean = name.replace(/[{}|]/g, ' ').replace(/\s+/g, ' ').trim();
  return clean.length > CONCEPT_LABEL_MAX ? `${clean.slice(0, CONCEPT_LABEL_MAX - 1).trimEnd()}…` : clean;
};
const GRID_RIGHT = 16;
const GRID_BOTTOM = 60;
const BAR_WIDTH = 3;
/** Events listed in a concept row's hover before "+N more". */
const HOVER_EVENTS_MAX = 12;

type CategoryDef = {
  table: string;
  label: string;
  color: string;
  dateField: string;
  dateColPreferred: string;
  dateColFallback: string;
  conceptCol: string;
};

const CATEGORY_DEFS: CategoryDef[] = [
  { table: 'visit_detail',         label: 'Visit',        color: '#a855f7',
    dateField: 'visit_detail_start_date',    dateColPreferred: 'visit_detail_start_datetime',    dateColFallback: 'visit_detail_start_date',    conceptCol: 'visit_detail_concept_id' },
  { table: 'condition_occurrence', label: 'Condition',    color: '#f97316',
    dateField: 'condition_start_date',       dateColPreferred: 'condition_start_datetime',       dateColFallback: 'condition_start_date',       conceptCol: 'condition_concept_id' },
  { table: 'drug_exposure',        label: 'Drug',         color: '#3b82f6',
    dateField: 'drug_exposure_start_date',   dateColPreferred: 'drug_exposure_start_datetime',   dateColFallback: 'drug_exposure_start_date',   conceptCol: 'drug_concept_id' },
  { table: 'procedure_occurrence', label: 'Procedure',    color: '#8b5cf6',
    dateField: 'procedure_date',             dateColPreferred: 'procedure_datetime',             dateColFallback: 'procedure_date',             conceptCol: 'procedure_concept_id' },
  { table: 'device_exposure',      label: 'Device',       color: '#06b6d4',
    dateField: 'device_exposure_start_date', dateColPreferred: 'device_exposure_start_datetime', dateColFallback: 'device_exposure_start_date', conceptCol: 'device_concept_id' },
  { table: 'measurement',          label: 'Measurement',  color: '#10b981',
    dateField: 'measurement_date',           dateColPreferred: 'measurement_datetime',           dateColFallback: 'measurement_date',           conceptCol: 'measurement_concept_id' },
  { table: 'observation',          label: 'Observation',  color: '#f59e0b',
    dateField: 'observation_date',           dateColPreferred: 'observation_datetime',           dateColFallback: 'observation_date',           conceptCol: 'observation_concept_id' },
];

// Rows that are not OMOP tables. Appended after CATEGORY_DEFS so the OMOP
// category indices are unchanged.
const IMAGING_LABEL = 'Imaging';
const WAVEFORM_LABEL = 'Waveform';
const IMAGING_COLOR = '#ec4899';
// Concept text that marks a procedure as imaging. A placeholder for the
// procedure -> StudyInstanceUID link the IVe spec calls for.
const IMAGING_RE =
  /(x-?ray|radiograph|\bct\b|computed tomograph|\bmri\b|magnetic resonance|ultrasound|sonograph|angiograph|mammograph|fluoroscop|imaging)/;
const WAVEFORM_COLOR = '#E9967A';

/**
 * Seconds into the record each successive waveform block opens at. The blocks
 * are positions in time, but they all resolve to one WFDB file, so without a
 * per-block offset every click would show the same opening traces. `_seq` on
 * each event carries its position; the viewer gets `_seq * WAVEFORM_BLOCK_OFFSET_SEC`.
 */
const WAVEFORM_BLOCK_OFFSET_SEC = 300;

const CATEGORIES = [...CATEGORY_DEFS.map((c) => c.label), IMAGING_LABEL, WAVEFORM_LABEL];
const IMAGING_CI = CATEGORY_DEFS.length;
const WAVEFORM_CI = CATEGORY_DEFS.length + 1;

const MOCK_DENSITY: Record<string, number> = {
  visit_detail: 14,
  condition_occurrence: 25,
  drug_exposure: 60,
  procedure_occurrence: 15,
  device_exposure: 6,
  measurement: 120,
  observation: 40,
};

const toIsoDate = (ts: number) => new Date(ts).toISOString().slice(0, 10);

/*
 * Demo fallback for the two non-OMOP rows (the `demo` prop, on only for the
 * cohorts in demoCohorts.ts).
 *
 * Used only when the real source returns nothing: most OMOP subjects have no
 * imaging procedures, and waveform records need a `waveformPrefix` pointing at
 * a bucket folder. Real data always wins, so this disappears on its own the
 * moment either source has rows.
 */

/** Instants: a few studies spread across the window. */
const mockImagingEvents = (startTs: number, endTs: number) => {
  const span = endTs - startTs;
  const studies = [
    { at: 0.04, label: 'XR CHEST 1 VIEW PORTABLE' },
    { at: 0.21, label: 'CT CHEST W CONTRAST' },
    { at: 0.38, label: 'XR CHEST 2 VIEWS' },
    { at: 0.66, label: 'MRI BRAIN W WO CONTRAST' },
    { at: 0.87, label: 'XR CHEST 1 VIEW PORTABLE' },
  ];
  return studies.map(({ at, label }, seq) => {
    const ts = startTs + span * at;
    return {
      name: IMAGING_LABEL,
      value: [IMAGING_CI, ts],
      itemStyle: { color: IMAGING_COLOR },
      _ci: IMAGING_CI,
      _kind: 'imaging',
      _demo: true,
      _seq: seq,
      _detail: { study: label, acquired: new Date(ts).toISOString(), source: 'demo' },
    };
  });
};

/**
 * Intervals: a handful of continuous recordings with gaps between them, which
 * is what a real bedside monitor produces — it is disconnected for transport
 * or a procedure and resumes after.
 *
 * Each block is `[startFraction, endFraction]` of whatever window the caller
 * asks for, so the widths on screen are real durations: the recordings stay
 * proportional whether the range is a week or a year, and no two are the same
 * length. Fixed rather than random so the row doesn't reshuffle on re-render.
 */
const MOCK_WAVEFORM_BLOCKS: [number, number][] = [
  [0.02, 0.14],
  [0.21, 0.33],
  [0.40, 0.62],
  [0.68, 0.76],
  [0.84, 0.97],
];

const mockWaveformEvents = (startTs: number, endTs: number) => {
  const span = endTs - startTs;
  return MOCK_WAVEFORM_BLOCKS.map(([from, to], seq) => {
    const begin = startTs + span * from;
    const end = startTs + span * to;
    return {
      name: WAVEFORM_LABEL,
      value: [WAVEFORM_CI, begin, end],
      itemStyle: { color: WAVEFORM_COLOR },
      _ci: WAVEFORM_CI,
      _kind: 'waveform',
      _demo: true,
      _seq: seq,
      _record: `demo/EPICU_DEMO-${Math.floor(begin / 1000)}`,
      _detail: {
        record: `EPICU_DEMO-${Math.floor(begin / 1000)}`,
        start: new Date(begin).toISOString(),
        end: new Date(end).toISOString(),
        duration_hours: ((end - begin) / HOUR).toFixed(1),
        channels: 'II, III, PLETH, RESP',
        source: 'demo',
      },
    };
  });
};

const mockGetOmopRows = (
  table: string,
  _params: { page: number; pageSize: number; sortOrder?: 'ASC' | 'DESC' },
  filters?: Record<string, unknown>,
): Promise<OmopTabularResponse> => {
  const def = CATEGORY_DEFS.find((d) => d.table === table);
  if (!def) return Promise.resolve({ header: [], rows: [] });

  const dateFilter = filters?.[def.dateField] as { between?: [string, string] } | undefined;
  const fromTs = dateFilter?.between?.[0] ? new Date(dateFilter.between[0]).getTime() : Date.now() - 30 * DAY;
  const toTs = dateFilter?.between?.[1] ? new Date(dateFilter.between[1]).getTime() + DAY - 1 : Date.now();

  const header = [def.dateColFallback, def.dateColPreferred, def.conceptCol];
  const count = MOCK_DENSITY[table] ?? 20;
  const rows: unknown[][] = [];
  for (let i = 0; i < count; i++) {
    const ts = fromTs + Math.random() * (toTs - fromTs);
    const d = new Date(ts);
    rows.push([
      d.toISOString().slice(0, 10),
      d.toISOString().replace('T', ' ').slice(0, 19),
      1000000 + Math.floor(Math.random() * 99999),
    ]);
  }

  const latency = 150 + Math.random() * 500;
  return new Promise((resolve) => setTimeout(() => resolve({ header, rows, count }), latency));
};

const getOmopRows = USE_MOCK ? mockGetOmopRows : realGetOmopRows;
const getCount = USE_MOCK
  ? (table: string) => Promise.resolve(MOCK_DENSITY[table] ?? 20)
  : getOmopCount;

interface CohortEventsTimelineProps {
  personId: string | number;
  startDate: string;
  endDate: string;
  /**
   * Scope every query to one visit instead of the whole person. The date range
   * then only frames the axis — the queries themselves are filtered by
   * `visit_occurrence_id` alone, so nothing recorded under the visit is
   * dropped for falling a few hours outside its start/end dates.
   */
  visitId?: string | number;
  /** When rendered inside a WidgetFrame, drop the standalone card chrome. */
  embedded?: boolean;
  /**
   * Bucket prefix holding this subject's waveform records, e.g.
   * `output/EPICU_E4104A`. Omitted, the Waveform row stays empty — there is no
   * waveform index table, so records are discovered by listing the bucket and
   * only layouts that carry a timestamp can be placed on the axis.
   */
  waveformPrefix?: string;
  /** Fill empty Imaging/Waveform rows with mock events. Off unless a demo cohort turns it on. */
  demo?: boolean;
}

export const CohortEventsTimeline: React.FC<CohortEventsTimelineProps> = ({ personId, startDate, endDate, visitId, embedded, waveformPrefix, demo = false }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);
  const [view, setView] = useState<{ start: number; end: number } | null>(null);
  /**
   * Held-back categories: ci → events in view, for categories whose count in
   * the visible range is over MAX_EVENTS_PER_RANGE and that aren't loaded for
   * it. Their row always shows, with a "zoom in" chip and hatched unloaded days.
   */
  const [held, setHeld] = useState<Record<number, number>>({});
  const [data, setData] = useState<any[]>([]);
  const [selected, setSelected] = useState<any | null>(null);
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  /** Y-axis label hover: the concept, then when each of its events happened and in which visit. */
  const [hoverTip, setHoverTip] = useState<{
    x: number;
    y: number;
    title: string;
    lines: { time: string; visit: string }[];
    more: number;
  } | null>(null);

  const dispatch = useAppDispatch();
  const conceptsState = useAppSelector((s) => s.ive.concepts);

  // Build the dynamic y-axis: for each category, either one row (collapsed) or
  // one row per unique concept_id (expanded). Each row carries enough metadata
  // to remap data points and to handle click-toggle.
  const displayRows = useMemo(() => {
    const rows: {
      ci: number;
      conceptId: string | null;
      label: string;          // rich-text formatted for axis
      plainLabel: string;     // raw label (used for click matching)
      color: string;
    }[] = [];
    CATEGORY_DEFS.forEach((def, ci) => {
      const items = data.filter((d) => d._ci === ci);
      const total = items.length;
      // Rows with no events in the window are left off the axis, unless held
      // back: then the events exist, they just aren't loaded at this zoom.
      if (!total && held[ci] == null) return;
      const distinct = new Set(items.map((d) => String(d._conceptId ?? '∅'))).size;

      if (!expanded.has(ci) || !total) {
        rows.push({
          ci,
          conceptId: null,
          plainLabel: def.label,
          label: `{name|${def.label}} {n|${total}} {d|${distinct}}`,
          color: def.color,
        });
        return;
      }
      const seen = new Set<string>();
      items.forEach((d) => seen.add(String(d._conceptId ?? '∅')));
      const cids = Array.from(seen).sort();
      cids.forEach((cid) => {
        const sub = items.filter((d) => String(d._conceptId ?? '∅') === cid).length;
        // The concept's name once the vocab cache has it; until then (or for
        // an unmapped id) the category and id.
        const name = cid !== '∅' ? conceptsState.byId[cid]?.concept_name : undefined;
        const subLabel = name ? conceptLabel(String(name)) : `${def.label} #${cid}`;
        rows.push({
          ci,
          conceptId: cid,
          plainLabel: subLabel,
          label: `{sub|${subLabel}} {n|${sub}}`,
          color: def.color,
        });
      });
    });

      // The non-OMOP rows. No concept expansion, so one row each.
      [
        { ci: IMAGING_CI, label: IMAGING_LABEL, color: IMAGING_COLOR },
        { ci: WAVEFORM_CI, label: WAVEFORM_LABEL, color: WAVEFORM_COLOR },
      ].forEach(({ ci, label, color }) => {
        const total = data.filter((d) => d._ci === ci).length;
        if (!total) return;
        rows.push({
          ci,
          conceptId: null,
          plainLabel: label,
          label: `{name|${label}} {n|${total}} {d|}`,
          color,
        });
      });

    return rows;
  }, [data, expanded, conceptsState.byId, held]);

  const indexLookup = useMemo(() => {
    const m = new Map<string, number>();
    displayRows.forEach((r, i) => m.set(`${r.ci}|${r.conceptId ?? '*'}`, i));
    return m;
  }, [displayRows]);

  const seriesData = useMemo(() => data.map((d) => {
    const cid = expanded.has(d._ci) ? String(d._conceptId ?? '∅') : '*';
    const idx = indexLookup.get(`${d._ci}|${cid}`);
    // Only the row index changes here. Everything after the timestamp has to
    // survive — value[2] is the interval end, and dropping it makes
    // renderItem treat a multi-hour recording as an instant and draw it at
    // BAR_WIDTH instead of stretching it across its real duration.
    return idx == null ? d : { ...d, value: [idx, ...d.value.slice(1)] };
  }), [data, expanded, indexLookup]);

  const chartHeight = GRID_TOP + GRID_BOTTOM + ROW_HEIGHT * Math.max(displayRows.length, 1);

  const displayRowsRef = useRef(displayRows);
  displayRowsRef.current = displayRows;
  const conceptsStateRef = useRef(conceptsState);
  conceptsStateRef.current = conceptsState;
  const personIdRef = useRef(personId);
  personIdRef.current = personId;
  const dispatchRef = useRef(dispatch);
  dispatchRef.current = dispatch;

  // Kick off concept-name loads for every distinct concept_id currently visible
  // in an expanded category row. Cached via redux; safe to call repeatedly.
  useEffect(() => {
    displayRows.forEach((r) => {
      if (r.conceptId && r.conceptId !== '∅') loadConcept(dispatch, r.conceptId, conceptsState);
    });
  }, [displayRows, conceptsState, dispatch]);

  const startTs = useMemo(() => new Date(startDate).getTime(), [startDate]);
  const endTs = useMemo(
    () => Math.max(startTs + DAY, new Date(endDate).getTime() + DAY - 1),
    [startTs, endDate],
  );

  /**
   * Events load for the viewport as it moves (loadViewport), in both scopes.
   * Visit scope adds visit_occurrence_id to every request and leaves the
   * track's outer edges open (see loadGap), so events filed under the visit
   * but dated a little outside its start/end still load.
   */
  const byVisit = visitId != null && visitId !== '';
  const [pendingCount, setPendingCount] = useState(0);
  // Bumped per subject/episode, so a late response for the previous one is dropped.
  const generation = useRef(0);

  /** The subject's visits, for the hovers ("Inpatient Visit · 2022-07-08 → 2022-07-15"). */
  const { visitLabel } = usePersonVisits(personId);
  const visitTextRef = useRef(visitLabel);
  visitTextRef.current = visitLabel;

  /**
   * The slider's track: the cohort window widened to the subject's observation
   * period once that lookup lands, so the view opens on the cohort range and
   * can still pan out to the rest of the record.
   */
  const [track, setTrack] = useState({ start: startTs, end: endTs });
  const trackRef = useRef(track);
  trackRef.current = track;
  const viewRef = useRef(view);
  viewRef.current = view;

  // Days loaded / in flight / over the guard, per category. Replaced per subject.
  const coverageRef = useRef(createCoverage());
  // Coverage lives in a ref; this re-renders whatever reads it.
  const [coverageVersion, bumpCoverage] = useReducer((n: number) => n + 1, 0);

  /** Append rows for one category, skipping any already loaded (by `<table>_id`). */
  const mergeRows = useCallback((rows: any[]) => {
    if (!rows.length) return;
    setData((prev) => {
      const seen = new Set(prev.map((d) => d._key).filter(Boolean));
      const fresh = rows.filter((r) => !r._key || !seen.has(r._key));
      return fresh.length ? [...prev, ...fresh] : prev;
    });
  }, []);

  /** OMOP rows of one table → timeline events (category points, plus imaging for procedures). */
  const toEvents = (def: CategoryDef, ci: number, res: OmopTabularResponse) => {
    const dateIdx = res.header.indexOf(def.dateColPreferred);
    const fbIdx = res.header.indexOf(def.dateColFallback);
    const conceptIdx = res.header.indexOf(def.conceptCol);
    const keyIdx = res.header.indexOf(`${def.table}_id`);
    const events: any[] = [];
    let imagingSeq = 0;
    for (const row of res.rows) {
      const raw = (dateIdx >= 0 ? row[dateIdx] : null) ?? (fbIdx >= 0 ? row[fbIdx] : null);
      if (raw == null || raw === '') continue;
      const ts = new Date(String(raw)).getTime();
      if (!Number.isFinite(ts)) continue;
      const detail: Record<string, unknown> = {};
      res.header.forEach((h, i) => { detail[h] = row[i]; });
      const key = keyIdx >= 0 ? `${def.table}:${row[keyIdx]}` : undefined;
      events.push({
        name: def.label,
        value: [ci, ts],
        itemStyle: { color: def.color },
        _table: def.table,
        _ci: ci,
        _key: key,
        _conceptId: conceptIdx >= 0 ? row[conceptIdx] : null,
        _detail: detail,
      });
      // Imaging rides on procedure_occurrence, where the dates are. There is no
      // procedure -> StudyInstanceUID link yet, so it is matched on concept text.
      if (def.table === 'procedure_occurrence' && IMAGING_RE.test(JSON.stringify(detail).toLowerCase())) {
        events.push({
          name: IMAGING_LABEL,
          value: [IMAGING_CI, ts],
          itemStyle: { color: IMAGING_COLOR },
          _ci: IMAGING_CI,
          _key: key && `imaging:${key}`,
          _kind: 'imaging',
          _seq: imagingSeq++,
          _detail: detail,
        });
      }
    }
    return events;
  };
  const toEventsRef = useRef(toEvents);
  toEventsRef.current = toEvents;

  /**
   * Load one category's events for `gap` (days not loaded yet). Counted first:
   * over MAX_EVENTS_PER_RANGE nothing loads, and if the gap reaches past the
   * bare viewport (the margin) the viewport part alone is tried once, since
   * that's what is on screen. Otherwise the rows load in pieces of at most
   * MAX_EVENTS_PER_FETCH (loadPiece). The gap is marked in flight before
   * anything awaits, so an overlapping zoom doesn't request it again, and
   * counts as loaded only once every piece has.
   */
  const loadGap = useCallback(
    (gen: number, def: CategoryDef, ci: number, gap: DaySpan, viewport: DaySpan | null): Promise<void> => {
      const cov = coverageRef.current;
      const narrow = () => {
        if (!viewport) return;
        const inner: DaySpan = [Math.max(gap[0], viewport[0]), Math.min(gap[1], viewport[1])];
        if (inner[0] > inner[1] || (inner[0] === gap[0] && inner[1] === gap[1])) return;
        return loadGap(gen, def, ci, inner, null);
      };
      // A range inside this one is already over the cap: so is this one.
      if (cov.tooManyWithin(def.label, gap) != null) return Promise.resolve(narrow());

      // Visit scope: a span touching the track's first (last) day is left open
      // on that side, so the visit's events dated before (after) its window
      // load too; visit_occurrence_id bounds the request either way.
      const edges = byVisit ? { lo: dayOf(trackRef.current.start), hi: dayOf(trackRef.current.end) } : null;
      const openLeft = (span: DaySpan) => !!edges && span[0] <= edges.lo;
      const openRight = (span: DaySpan) => !!edges && span[1] >= edges.hi;
      const filtersFor = (span: DaySpan) => {
        const date =
          openLeft(span) && openRight(span)
            ? null
            : openLeft(span)
              ? { lt: isoOfDay(span[1] + 1) }
              : openRight(span)
                ? { gt: isoOfDay(span[0] - 1) }
                : { between: [isoOfDay(span[0]), isoOfDay(span[1])] };
        return {
          person_id: personId,
          ...(byVisit ? { visit_occurrence_id: visitId } : {}),
          ...(date ? { [def.dateField]: date } : {}),
        };
      };
      const covers: DaySpan = [openLeft(gap) ? OPEN_MIN : gap[0], openRight(gap) ? OPEN_MAX : gap[1]];
      // pageSize 0 is unbounded, which the server allows because the request
      // is scoped to one person_id.
      const fetchRows = (span: DaySpan) =>
        getOmopRows(def.table, { page: 1, pageSize: 0, sortOrder: 'ASC' }, filtersFor(span)).then((res) => {
          if (gen === generation.current) mergeRows(toEventsRef.current(def, ci, res));
        });
      // Rows of `span`, whose count is known: one request when it fits, else
      // count the left half (the right is the rest) and load each. A single
      // day can't be split by date, so it loads whole.
      const loadPiece = (span: DaySpan, count: number): Promise<void> => {
        if (!count || gen !== generation.current) return Promise.resolve();
        if (count <= MAX_EVENTS_PER_FETCH || span[0] === span[1]) return fetchRows(span);
        const mid = Math.floor((span[0] + span[1]) / 2);
        const left: DaySpan = [span[0], mid];
        const right: DaySpan = [mid + 1, span[1]];
        return getCount(def.table, filtersFor(left)).then((leftCount) =>
          Promise.all([loadPiece(left, leftCount), loadPiece(right, count - leftCount)]).then(() => undefined),
        );
      };

      cov.begin(def.label, gap);
      bumpCoverage();
      return getCount(def.table, filtersFor(gap))
        .then((count) => {
          if (gen !== generation.current) return;
          if (count > MAX_EVENTS_PER_RANGE) {
            cov.finish(def.label, gap, false);
            cov.markTooMany(def.label, gap, count);
            bumpCoverage();
            return narrow();
          }
          return loadPiece(gap, count).then(() => {
            cov.finish(def.label, gap, true, covers);
            if (gen === generation.current) bumpCoverage();
          });
        })
        .catch((e: Error) => {
          // Not covered, so the next viewport change retries it (rows already
          // merged from pieces that did load are de-duplicated by key).
          cov.finish(def.label, gap, false);
          if (gen === generation.current) bumpCoverage();
          console.warn(`[ive] timeline ${def.table} ${isoOfDay(gap[0])}→${isoOfDay(gap[1])} failed:`, e.message);
        });
    },
    [personId, visitId, byVisit, mergeRows],
  );

  /** Fetch whatever the viewport (plus margin, within the track) is missing, per category. */
  const loadViewport = useCallback(
    (gen: number, v: { start: number; end: number }) => {
      const tr = trackRef.current;
      const vs = dayOf(Math.max(v.start, tr.start));
      const ve = dayOf(Math.min(v.end, tr.end));
      if (ve < vs) return Promise.resolve();
      const m = Math.ceil((ve - vs + 1) * VIEWPORT_MARGIN);
      const wide: DaySpan = [Math.max(vs - m, dayOf(tr.start)), Math.min(ve + m, dayOf(tr.end))];
      const cov = coverageRef.current;
      const tasks = CATEGORY_DEFS.flatMap((def, ci) =>
        cov.gaps(def.label, wide).map((gap) => loadGap(gen, def, ci, gap, [vs, ve])),
      );
      if (!tasks.length) return Promise.resolve();
      setPendingCount((n) => n + 1);
      return Promise.allSettled(tasks)
        .then(() => undefined)
        .finally(() => {
          if (gen === generation.current) setPendingCount((n) => Math.max(0, n - 1));
        });
    },
    [loadGap],
  );

  // A new subject or episode: reset, then load its events (or the visit's).
  useEffect(() => {
    const gen = ++generation.current;
    setPendingCount(0);
    setData([]);
    coverageRef.current = createCoverage();
    bumpCoverage();
    const initialTrack = { start: startTs, end: endTs };
    trackRef.current = initialTrack;
    setTrack(initialTrack);

    // Imaging demo: only when the first data in view has no real imaging.
    const seedImagingDemo = () => {
      if (gen !== generation.current || !demo) return;
      setData((prev) =>
        prev.some((d) => d._ci === IMAGING_CI) ? prev : [...prev, ...mockImagingEvents(startTs, endTs)],
      );
    };

    // The cohort (or visit) window first; the viewport effect takes over from there.
    loadViewport(gen, { start: startTs, end: endTs }).then(seedImagingDemo);

    if (!byVisit) {
      // Widen the track to the observation period, so the slider can pan past
      // the cohort window. Failing that, it stays the cohort window.
      getOmopRows('observation_period', { page: 1, pageSize: 0 }, { person_id: personId })
        .then((res) => {
          if (gen !== generation.current) return;
          const si = res.header.indexOf('observation_period_start_date');
          const ei = res.header.indexOf('observation_period_end_date');
          let lo = startTs;
          let hi = endTs;
          for (const row of res.rows) {
            const s = new Date(String(row[si])).getTime();
            const e = new Date(String(row[ei])).getTime() + DAY - 1;
            if (Number.isFinite(s)) lo = Math.min(lo, s);
            if (Number.isFinite(e)) hi = Math.max(hi, e);
          }
          if (lo < startTs || hi > endTs) setTrack({ start: lo, end: hi });
        })
        .catch(() => undefined);
    }

    // Waveform recordings are not an OMOP table: they are discovered from the
    // bucket (whole episode) and drawn as intervals. EPICU records carry an
    // epoch in the filename, which is what makes them placeable at all.
    const seedWaveformDemo = () => {
      if (gen !== generation.current || !demo) return;
      setData((prev) => [...prev.filter((d) => d._ci !== WAVEFORM_CI), ...mockWaveformEvents(startTs, endTs)]);
    };
    if (!waveformPrefix) {
      seedWaveformDemo();
    } else {
      listWaveformRecords(waveformPrefix)
        .then((records: WaveformRecord[]) => {
          if (gen !== generation.current) return;
          const rows = records
            .filter((r) => r.startMs != null)
            .map((r, seq) => ({
              name: WAVEFORM_LABEL,
              value: [WAVEFORM_CI, r.startMs, r.startMs! + (r.durationSec ?? 0) * 1000],
              itemStyle: { color: WAVEFORM_COLOR },
              _ci: WAVEFORM_CI,
              _kind: 'waveform',
              _seq: seq,
              _record: r.record,
              _detail: {
                record: r.label,
                start: new Date(r.startMs!).toISOString(),
                duration_hours: ((r.durationSec ?? 0) / 3600).toFixed(2),
              },
            }));
          if (!rows.length) return seedWaveformDemo();
          setData((prev) => [...prev.filter((d) => d._ci !== WAVEFORM_CI), ...rows]);
        })
        .catch(seedWaveformDemo);
    }
    // loadViewport changes only with personId / visitId; toEvents is read through a ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startTs, endTs, personId, visitId, demo, waveformPrefix]);

  const loading = pendingCount > 0;

  const dataRef = useRef(data);
  dataRef.current = data;

  /**
   * Over MAX_KEPT_EVENTS: drop OMOP events (and the imaging marks derived from
   * them) far from the view, and forget those days in the coverage. Waveform
   * and demo rows aren't fetched by range, so they stay. Events are kept one
   * day past the forgotten boundary, since an event's drawn time (datetime)
   * can fall a day off the date column the requests filter on; any it then
   * re-fetches are de-duplicated by key.
   */
  const evictFar = useCallback((v: { start: number; end: number }) => {
    if (dataRef.current.length <= MAX_KEPT_EVENTS) return;
    const vs = dayOf(v.start);
    const ve = dayOf(v.end);
    const pad = Math.ceil((ve - vs + 1) * Math.max(KEEP_VIEW_WIDTHS, VIEWPORT_MARGIN));
    const keep: DaySpan = [vs - pad, ve + pad];
    coverageRef.current.retain(keep);
    bumpCoverage();
    setData((prev) =>
      prev.filter((d) => {
        if (!d._table && !String(d._key ?? '').startsWith('imaging:')) return true;
        const day = dayOf(Number(d.value[1]));
        return day >= keep[0] - 1 && day <= keep[1] + 1;
      }),
    );
  }, []);

  // The viewport settled (slider, wheel, drag), or the track widened: load
  // what it's missing. Debounced so a drag fetches once, where it stops.
  useEffect(() => {
    if (!view) return;
    const gen = generation.current;
    const t = setTimeout(() => {
      evictFar(view);
      loadViewport(gen, view);
    }, VIEWPORT_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [view, track, loadViewport, evictFar]);

  // Visit scope: the open-ended edge requests can return events dated outside
  // the visit window; stretch the track to them so they're on the axis.
  useEffect(() => {
    if (!byVisit) return;
    let lo = Infinity;
    let hi = -Infinity;
    for (const d of data) {
      if (d._demo) continue;
      const a = Number(d.value[1]);
      const b = d.value[2] != null ? Number(d.value[2]) : a;
      if (Number.isFinite(a)) lo = Math.min(lo, a);
      if (Number.isFinite(b)) hi = Math.max(hi, b);
    }
    const tr = trackRef.current;
    if (lo < tr.start || hi > tr.end) setTrack({ start: Math.min(tr.start, lo), end: Math.max(tr.end, hi) });
  }, [data, byVisit]);

  // A wider track: stretch the axis and slider to it, keeping the current view.
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    chart.setOption({ xAxis: { min: track.start, max: track.end } });
    const v = viewRef.current;
    if (v) chart.dispatchAction({ type: 'dataZoom', startValue: v.start, endValue: v.end });
  }, [track]);

  // Once a subject's events have loaded, zoom to the span they cover in the
  // cohort window (padded), so a multi-year window doesn't squeeze them into a
  // sliver. The slider spans the whole track; dragging out shows the rest.
  const zoomedGen = useRef(-1);
  useEffect(() => {
    const chart = chartRef.current;
    if (loading || !chart || zoomedGen.current === generation.current) return;
    // Person scope: events inside the cohort window only (the margin loads some
    // outside it). Visit scope: all of them, since all are the visit's.
    const times = data
      .filter((d) => !d._demo)
      .map((d) => Number(d.value[1]))
      .filter((t) => Number.isFinite(t) && (byVisit || (t >= startTs && t <= endTs)));
    if (!times.length) return;
    zoomedGen.current = generation.current;
    const lo = Math.min(...times);
    const hi = Math.max(...times);
    const pad = Math.max((hi - lo) * 0.05, HOUR);
    chart.dispatchAction({
      type: 'dataZoom',
      startValue: Math.max(startTs, lo - pad),
      endValue: Math.min(endTs, hi + pad),
    });
  }, [loading, data, startTs, endTs, byVisit]);

  // Init chart once.
  useEffect(() => {
    if (!containerRef.current) return;
    const chart = echarts.init(containerRef.current);
    chartRef.current = chart;

    const renderItem = (params: any, api: any) => {
      const ci = api.value(0);
      const point = api.coord([api.value(1), ci]);
      const height = api.size([0, 1])[1] * 0.4;

      // value[2] = end timestamp. A waveform block is a continuous recording, so
      // it spans its real duration instead of being drawn as an instant — a 24h
      // record and a lab draw should not look alike. Floored at BAR_WIDTH so a
      // short record stays visible when the axis is zoomed out.
      const endVal = api.value(2);
      const isInterval = endVal != null && Number.isFinite(Number(endVal));
      const width = isInterval
        ? Math.max(api.coord([Number(endVal), ci])[0] - point[0], BAR_WIDTH)
        : BAR_WIDTH;
      const x = isInterval ? point[0] : point[0] - BAR_WIDTH / 2;

      const rect = echarts.graphic.clipRectByRect(
        { x, y: point[1] - height / 2, width, height },
        { x: params.coordSys.x, y: params.coordSys.y, width: params.coordSys.width, height: params.coordSys.height },
      );
      if (!rect) return;
      const r = BAR_WIDTH / 2;
      return {
        type: 'rect',
        shape: { ...rect, r: [r, r, r, r] },
        style: api.style(),
      };
    };

    // Whole window until the events load; then it zooms to them (below).
    setView({ start: startTs, end: endTs });

    chart.setOption({
      tooltip: {
        confine: true,
        backgroundColor: '#ffffff',
        borderColor: '#e2e8f0',
        borderWidth: 1,
        textStyle: { color: '#0f172a' },
        extraCssText: 'max-width: 360px; white-space: normal; box-shadow: 0 10px 24px rgba(15,23,42,0.12);',
        // Four fields only. The row's other columns were noise — the OMOP
        // tables are wide and the dump pushed the useful values off the top.
        // concept_name comes from the same redux concept cache the y-axis
        // hover reads, so an id already resolved there shows a name here.
        formatter: (params: any) => {
          const d = params.data || {};
          const escape = (v: unknown) =>
            String(v).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c] as string));
          const fmt = (t: number) => new Date(t).toISOString().replace('T', ' ').slice(0, 19);

          const cid = d._conceptId;
          const key = cid == null ? null : String(cid);
          const cached = key ? conceptsStateRef.current.byId[key] : null;
          const conceptName = cached?.concept_name
            ?? (key && conceptsStateRef.current.loading[key] ? 'loading…' : null);

          // Measurement-ish columns, in the order the table returns them:
          // value_as_number, value_as_concept_id, value_source_value,
          // range_low, range_high, unit_concept_id, unit_source_value. A
          // condition or drug row has none of these, so nothing is appended.
          const measures = Object.entries(d._detail || {}).filter(([k]) =>
            /^(value|range|unit)/i.test(k),
          ) as [string, unknown][];

          const visitId = d._detail?.visit_occurrence_id;
          const rows: [string, unknown][] = [
            ['concept_name', conceptName],
            ['concept_id', cid],
            ['time', fmt(params.value[1])],
            ...(params.value[2] != null ? [['end', fmt(params.value[2])] as [string, unknown]] : []),
            ...measures,
            ['visit', visitTextRef.current(visitId)],
            ['visit_id', visitId],
            ['person_id', personIdRef.current],
          ];

          const body = rows
            .map(([k, v]) => {
              const val = v == null || v === ''
                ? '<span style="color:#94a3b8">—</span>'
                : `<span style="color:#1e293b">${escape(v)}</span>`;
              return (
                `<tr><td style="color:#64748b;padding-right:10px;font-size:10px;white-space:nowrap">${k}</td>` +
                `<td style="font-size:10px;font-family:ui-monospace,Menlo,monospace">${val}</td></tr>`
              );
            })
            .join('');

          return `<table style="border-collapse:collapse">${body}</table>`;
        },
      },
      grid: { left: GRID_LEFT, right: GRID_RIGHT, top: GRID_TOP, bottom: GRID_BOTTOM },
      xAxis: {
        type: 'value',
        min: startTs,
        max: endTs,
        scale: true,
        axisLabel: {
          fontSize: 10,
          color: '#94a3b8',
          formatter: (val: number) => {
            const d = new Date(val);
            return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:00`;
          },
        },
        splitLine: { lineStyle: { color: '#e2e8f033' } },
      },
      yAxis: {
        data: CATEGORIES,
        triggerEvent: true,
        axisLabel: {
          fontSize: 10,
          color: '#64748b',
          fontWeight: 600,
          formatter: (v: string) => v,
          rich: {
            name: { color: '#475569', fontWeight: 700, fontSize: 10, padding: [0, 4, 0, 0] },
            sub: { color: '#64748b', fontWeight: 500, fontSize: 9, padding: [0, 4, 0, 0] },
            n: {
              color: '#334155',
              backgroundColor: 'rgba(100, 116, 139, 0.18)',
              padding: [2, 5, 2, 5],
              borderRadius: 8,
              fontSize: 9,
              fontWeight: 700,
            },
            d: {
              color: '#1d4ed8',
              backgroundColor: 'rgba(59, 130, 246, 0.18)',
              padding: [2, 5, 2, 5],
              borderRadius: 8,
              fontSize: 9,
              fontWeight: 700,
            },
          },
        },
        axisLine: { show: false },
        axisTick: { show: false },
      },
      dataZoom: [
        // The slider's track: the cohort window until the observation period widens it.
        {
          type: 'slider', filterMode: 'weakFilter', showDataShadow: false, height: 20, bottom: 16,
          // Same left/right as the grid, so the episode dates under it line up with its ends.
          left: GRID_LEFT, right: GRID_RIGHT,
          startValue: startTs, endValue: endTs, minValueSpan: HOUR,
          labelFormatter: (v: number) => fmtSliderLabel(v),
          textStyle: { fontSize: 9, color: '#64748b' },
        },
        {
          type: 'inside', filterMode: 'weakFilter', startValue: startTs, endValue: endTs,
          minValueSpan: HOUR, zoomOnMouseWheel: true, moveOnMouseMove: true,
        },
      ],
      animation: true,
      animationDurationUpdate: 300,
      series: [{
        type: 'custom',
        renderItem,
        itemStyle: { opacity: 0.85 },
        encode: { x: 1, y: 0 },
        animation: false,
        data: [],
      }],
    });

    const onZoom = () => {
      const opt: any = chart.getOption();
      const dz = opt?.dataZoom?.[0];
      if (!dz) return;
      const tr = trackRef.current;
      const span = tr.end - tr.start;
      const s = typeof dz.startValue === 'number' ? dz.startValue : tr.start + ((dz.start ?? 0) / 100) * span;
      const e = typeof dz.endValue === 'number' ? dz.endValue : tr.start + ((dz.end ?? 100) / 100) * span;
      setView({ start: s, end: e });
    };
    chart.on('datazoom', onZoom);

    // Click on a waveform or imaging block opens it in a viewer; click on a
    // y-axis label toggles expansion for that category.
    const onAxisClick = (params: any) => {
      if (params.componentType === 'series') {
        const d = params.data || {};
        if (d._kind === 'waveform' || d._kind === 'imaging') setSelected(d);
        return;
      }
      if (params.componentType !== 'yAxis' || params.targetType !== 'axisLabel') return;
      const idx = typeof params.dataIndex === 'number' ? params.dataIndex : -1;
      const row = idx >= 0 ? displayRowsRef.current[idx] : null;
      const ci = row
        ? row.ci
        : CATEGORY_DEFS.findIndex((d) => {
            const label = String(params.value ?? '');
            return label === d.label || label.startsWith(`${d.label} #`);
          });
      if (ci < 0) return;
      setExpanded((prev) => {
        const next = new Set(prev);
        if (next.has(ci)) next.delete(ci);
        else next.add(ci);
        return next;
      });
    };
    chart.on('click', onAxisClick);

    const onAxisHover = (params: any) => {
      // Hovering a point warms its concept name. Only expanded rows preload
      // theirs, so without this a collapsed category's tooltip could only ever
      // show the bare id. loadConcept is cached and deduped, so repeat hovers
      // over the same concept cost nothing.
      if (params.componentType === 'series') {
        const cid = params.data?._conceptId;
        if (cid != null && cid !== '') {
          loadConcept(dispatchRef.current, cid, conceptsStateRef.current);
        }
        return;
      }
      if (params.componentType !== 'yAxis' || params.targetType !== 'axisLabel') return;
      const idx = typeof params.dataIndex === 'number' ? params.dataIndex : -1;
      const row = idx >= 0 ? displayRowsRef.current[idx] : null;
      if (!row || !row.conceptId || row.conceptId === '∅') {
        setHoverTip(null);
        return;
      }
      const ev = params.event?.event as MouseEvent | undefined;
      const rect = containerRef.current?.getBoundingClientRect();
      const x = ev && rect ? ev.clientX - rect.left : 12;
      const y = ev && rect ? ev.clientY - rect.top : 12;
      const cached = conceptsStateRef.current.byId[String(row.conceptId)];
      const name = cached?.concept_name;
      const title = name
        ? `${name} (${row.conceptId})`
        : `Concept ${row.conceptId}${conceptsStateRef.current.loading[String(row.conceptId)] ? ' · loading…' : ''}`;
      // When each loaded event of this concept happened, and in which visit.
      const events = dataRef.current
        .filter((d) => d._ci === row.ci && String(d._conceptId ?? '∅') === row.conceptId)
        .sort((a, b) => Number(a.value[1]) - Number(b.value[1]));
      const fmtEv = (t: number) => new Date(t).toISOString().replace('T', ' ').slice(0, 16);
      const lines = events.slice(0, HOVER_EVENTS_MAX).map((d) => ({
        time: fmtEv(Number(d.value[1])),
        visit: visitTextRef.current(d._detail?.visit_occurrence_id) ?? 'no visit',
      }));
      setHoverTip({ x: x + 12, y: y + 12, title, lines, more: Math.max(0, events.length - lines.length) });
    };
    const onAxisLeave = (params: any) => {
      if (params.componentType !== 'yAxis' || params.targetType !== 'axisLabel') return;
      setHoverTip(null);
    };
    chart.on('mouseover', onAxisHover);
    chart.on('mouseout', onAxisLeave);

    const onResize = () => chart.resize();
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      chart.off('datazoom', onZoom);
      chart.off('click', onAxisClick);
      chart.off('mouseover', onAxisHover);
      chart.off('mouseout', onAxisLeave);
      chart.dispose();
      chartRef.current = null;
    };
  }, [startTs, endTs]);

  // Update y-axis labels and series data when data or expansion changes.
  // Run on the next frame so the container's new height (driven by displayRows)
  // is committed before chart.resize() recomputes the grid.
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const raf = requestAnimationFrame(() => {
      chart.resize();
      chart.setOption({
        yAxis: { data: displayRows.map((r) => r.label) },
        series: [{ data: seriesData }],
      });
    });
    return () => cancelAnimationFrame(raf);
  }, [seriesData, displayRows]);

  const fmtTs = (t: number) => {
    const d = new Date(t);
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  };
  const spanH = view ? (view.end - view.start) / HOUR : (endTs - startTs) / HOUR;
  const totalH = (track.end - track.start) / HOUR;

  // Which categories are held back in view (see `held`). Set only when it
  // changes, so a coverage bump doesn't redraw the axis for nothing.
  useEffect(() => {
    const next: Record<number, number> = {};
    if (view) {
      const cov = coverageRef.current;
      const span: DaySpan = [dayOf(Math.max(view.start, track.start)), dayOf(Math.min(view.end, track.end))];
      if (span[1] >= span[0]) {
        CATEGORY_DEFS.forEach((def, ci) => {
          const count = cov.tooManyOverlapping(def.label, span);
          if (count != null && cov.missing(def.label, span).length) next[ci] = count;
        });
      }
    }
    setHeld((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
  }, [view, track, coverageVersion]);

  /**
   * Overlay geometry, in pixels over the chart: days still loading (a faint
   * band across the grid) and, per held-back category, where its chip sits
   * and which days on its rows aren't loaded (hatched). On the next frame, so
   * the y-axis update above has been applied before rows are measured.
   */
  type Band = { left: number; width: number };
  const [overlay, setOverlay] = useState<{
    loading: Band[];
    held: { ci: number; label: string; count: number; chipY: number; rows: { y: number; bands: Band[] }[] }[];
  }>({ loading: [], held: [] });
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !view) return setOverlay({ loading: [], held: [] });
    const raf = requestAnimationFrame(() => {
      const toBands = (spans: DaySpan[]): Band[] =>
        spans.flatMap(([s, e]) => {
          const a = Math.max(s * DAY, view.start);
          const b = Math.min((e + 1) * DAY, view.end);
          if (b <= a) return [];
          const x0 = chart.convertToPixel({ xAxisIndex: 0 }, a) as number;
          const x1 = chart.convertToPixel({ xAxisIndex: 0 }, b) as number;
          return Number.isFinite(x0) && Number.isFinite(x1) ? [{ left: x0, width: Math.max(x1 - x0, 2) }] : [];
        });
      const cov = coverageRef.current;
      const span: DaySpan = [dayOf(Math.max(view.start, track.start)), dayOf(Math.min(view.end, track.end))];
      const heldMarks = Object.entries(held).flatMap(([key, count]) => {
        const ci = Number(key);
        const def = CATEGORY_DEFS[ci];
        const idxs = displayRows.map((r, i) => (r.ci === ci ? i : -1)).filter((i) => i >= 0);
        if (!def || !idxs.length) return [];
        const ys = idxs.map((i) => chart.convertToPixel({ yAxisIndex: 0 }, i) as number);
        if (!ys.every(Number.isFinite)) return [];
        // Not loaded and not in flight (in-flight days already pulse).
        const bands = toBands(span[1] >= span[0] ? cov.gaps(def.label, span) : []);
        return [{ ci, label: def.label, count, chipY: Math.max(...ys), rows: ys.map((y) => ({ y, bands })) }];
      });
      setOverlay({ loading: toBands(cov.pendingSpans()), held: heldMarks });
    });
    return () => cancelAnimationFrame(raf);
  }, [view, track, coverageVersion, chartHeight, held, displayRows]);

  /** Halve the view around its centre: the held-back rows load once a range fits. */
  const zoomIn = () => {
    const chart = chartRef.current;
    const v = viewRef.current;
    if (!chart || !v) return;
    const c = (v.start + v.end) / 2;
    const half = Math.max((v.end - v.start) / 4, HOUR / 2);
    chart.dispatchAction({
      type: 'dataZoom',
      startValue: Math.max(track.start, c - half),
      endValue: Math.min(track.end, c + half),
    });
  };

  return (
    <div className={embedded ? 'h-full' : 'bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-sm dark:shadow-xl overflow-hidden'}>
      {!embedded && (
        <div className="px-4 py-2 bg-slate-50 dark:bg-slate-800/30 border-b border-slate-200 dark:border-slate-800">
          <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300 uppercase tracking-widest">
            Subject Events Timeline
          </span>
        </div>
      )}
      <div className="relative">
        <div ref={containerRef} className="w-full" style={{ height: chartHeight }} />
        {/* Days in view still loading: a faint band over the grid, so blank reads as "loading", not "no events". */}
        {overlay.loading.map((b, i) => (
          <div
            key={i}
            className="absolute bg-slate-400/10 dark:bg-slate-500/10 animate-pulse pointer-events-none"
            style={{ left: b.left, width: b.width, top: GRID_TOP, height: chartHeight - GRID_TOP - GRID_BOTTOM }}
          />
        ))}
        {/* Held-back rows: hatch the days not loaded, so a blank row reads "not shown", not "none". */}
        {overlay.held.flatMap((h) =>
          h.rows.flatMap((r, ri) =>
            r.bands.map((b, bi) => (
              <div
                key={`${h.ci}:${ri}:${bi}`}
                className="absolute pointer-events-none rounded-sm"
                style={{
                  left: b.left,
                  width: b.width,
                  top: r.y - ROW_HEIGHT * 0.3,
                  height: ROW_HEIGHT * 0.6,
                  backgroundImage:
                    'repeating-linear-gradient(135deg, rgba(245,158,11,0.22) 0 4px, transparent 4px 9px)',
                }}
              />
            )),
          ),
        )}
        {/* The chip beside the row's badges: hover says why, click zooms in. */}
        {overlay.held.map((h) => (
          <button
            key={`chip:${h.ci}`}
            type="button"
            onClick={zoomIn}
            title={`${h.count.toLocaleString()} ${h.label.toLowerCase()} events in this range: too many to load at this zoom. Click (or zoom in) to see them.`}
            className="absolute z-10 -translate-y-1/2 flex items-center gap-0.5 rounded-full border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/80 px-1.5 py-0.5 text-[9px] font-bold text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900 transition-colors"
            style={{ left: GRID_LEFT + 4, top: h.chipY }}
          >
            <span className="material-symbols-outlined text-[11px] leading-none">zoom_in</span>
            {h.count >= 1000 ? `${(h.count / 1000).toFixed(1)}k` : h.count}
          </button>
        ))}
        {/* The slider's track: label its two ends. */}
        <div
          className="absolute bottom-0.5 flex justify-between text-[9px] font-mono text-slate-400 pointer-events-none"
          style={{ left: GRID_LEFT, right: GRID_RIGHT }}
        >
          <span>{toIsoDate(track.start)}</span>
          <span>{toIsoDate(track.end)}</span>
        </div>
        {!displayRows.length && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <p className="text-xs text-slate-400 italic">
              {loading ? 'Loading events…' : 'No events for this subject in this window.'}
            </p>
          </div>
        )}
        {hoverTip && (
          <div
            className="pointer-events-none absolute z-20 rounded-md border px-2 py-1 text-[11px] shadow-lg"
            style={{
              left: hoverTip.x,
              top: hoverTip.y,
              maxWidth: 380,
              background: '#0f172a',
              borderColor: '#1e293b',
              color: '#e2e8f0',
            }}
          >
            <div className="font-semibold">{hoverTip.title}</div>
            {hoverTip.lines.length > 0 && (
              <table className="mt-1 border-collapse text-[10px]">
                <tbody>
                  {hoverTip.lines.map((l, i) => (
                    <tr key={i}>
                      <td className="pr-2 font-mono whitespace-nowrap text-slate-300 align-top">{l.time}</td>
                      <td className="text-slate-400">{l.visit}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {hoverTip.more > 0 && (
              <div className="mt-0.5 text-[10px] text-slate-500">+{hoverTip.more} more loaded</div>
            )}
          </div>
        )}
      </div>

      <div className="flex justify-end px-6 py-3 bg-slate-50/50 dark:bg-slate-800/20 border-t border-slate-200 dark:border-slate-800">
        <span className="text-[10px] text-slate-400 font-mono">
          {visitId ? `visit ${visitId}` : `person ${personId}`} ·{' '}
          {view ? `${fmtTs(view.start)} → ${fmtTs(view.end)}` : `${startDate} → ${endDate}`}
          {' · '}{spanH.toFixed(1)}h / {totalH.toFixed(0)}h
          {!byVisit && ` · cohort ${startDate} → ${endDate}`}
          {loading ? ' · loading…' : ` · ${data.length} events`}
        </span>
      </div>

      {/*
        The traces for the clicked recording. `showControls={false}` drops the
        record-path and offset header — the block already says which record
        this is, and it isn't editable from here. A demo block has no real
        record behind it, so the panel falls back to its own default file.
      */}
      <Popup
        open={selected !== null}
        onClose={() => setSelected(null)}
        title={
          selected?._kind === 'imaging'
            ? `Imaging · ${selected?._detail?.study ?? 'Study'}`
            : selected?._detail?.record
              ? `Waveform · ${selected._detail.record}`
              : 'Waveform'
        }
        widthClass="w-[90vw] max-w-none"
      >
        {selected?._kind === 'imaging' ? (
          <StudyPopup key={`study:${selected?._seq ?? 0}`} seq={selected?._seq ?? 0} />
        ) : (
          <WaveformPanel
            key={`${selected?._record ?? 'default'}:${selected?._seq ?? 0}`}
            showControls={false}
            chrome={false}
            defaultFilename={selected?._demo ? undefined : selected?._record}
            defaultOffset={(selected?._seq ?? 0) * WAVEFORM_BLOCK_OFFSET_SEC}
          />
        )}
      </Popup>
    </div>
  );
};


/* ───────────────── Widget wrapper ───────────────── */

const CohortTimelineWidget: React.FC<WidgetComponentProps<CohortWidgetConfig>> = ({
  title, config, isEditMode, onRemove, onEdit,
}) => (
  <WidgetFrame title={title} isEditMode={isEditMode} onRemove={onRemove} onEdit={onEdit}>
    <CohortEventsTimeline
      embedded
      personId={personOf(config)}
      startDate={config.startDate ?? DEFAULT_START_DATE}
      endDate={config.endDate ?? DEFAULT_END_DATE}
      demo={isDemoCohort(config.cohortDefinitionId)}
    />
  </WidgetFrame>
);

export default CohortTimelineWidget;
