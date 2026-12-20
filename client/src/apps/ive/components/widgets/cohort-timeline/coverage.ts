/**
 * Which date ranges of a subject's events the timeline already holds, per
 * category, so a viewport change fetches only the days it doesn't have.
 *
 * Ranges are inclusive spans of UTC day numbers (ms / DAY, floored): the OMOP
 * date filters (`between` on a `_date` column) work in whole days, so a day
 * is the smallest unit a request can cover and edge days never overlap.
 *
 * Per category a range is either `pending` (requested, not back yet — counted
 * as covered so a second zoom doesn't ask again), `done` (every event in it
 * is loaded), or recorded as `too many` (its countOnly was over the guard, so
 * nothing was loaded; any span containing it is over the guard too).
 */

export const DAY_MS = 24 * 3600 * 1000;

/** Inclusive [firstDay, lastDay], UTC day numbers. */
export type DaySpan = [number, number];

/** Day numbers standing for "no bound": a request open on that side covered everything past it. */
export const OPEN_MIN = -1e7;
export const OPEN_MAX = 1e7;

export const dayOf = (ts: number) => Math.floor(ts / DAY_MS);
export const isoOfDay = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);

/** Sorted, with overlapping or touching spans joined. */
const normalize = (spans: DaySpan[]): DaySpan[] => {
  const sorted = [...spans].sort((a, b) => a[0] - b[0]);
  const out: DaySpan[] = [];
  for (const [s, e] of sorted) {
    const last = out[out.length - 1];
    if (last && s <= last[1] + 1) last[1] = Math.max(last[1], e);
    else out.push([s, e]);
  }
  return out;
};

/** The parts of `span` no span in `taken` covers. */
export const subtract = (span: DaySpan, taken: DaySpan[]): DaySpan[] => {
  const out: DaySpan[] = [];
  let cur = span[0];
  for (const [s, e] of normalize(taken)) {
    if (e < cur) continue;
    if (s > span[1]) break;
    if (s > cur) out.push([cur, s - 1]);
    cur = Math.max(cur, e + 1);
    if (cur > span[1]) break;
  }
  if (cur <= span[1]) out.push([cur, span[1]]);
  return out;
};

const contains = (outer: DaySpan, inner: DaySpan) => outer[0] <= inner[0] && outer[1] >= inner[1];
const overlaps = (a: DaySpan, b: DaySpan) => a[0] <= b[1] && b[0] <= a[1];

export function createCoverage() {
  const done = new Map<string, DaySpan[]>();
  const pending = new Map<string, DaySpan[]>();
  const tooMany = new Map<string, { span: DaySpan; count: number }[]>();
  const list = <T>(m: Map<string, T[]>, key: string) => m.get(key) ?? [];

  return {
    /** Parts of `span` neither loaded nor in flight for `key`: what to fetch. */
    gaps: (key: string, span: DaySpan) => subtract(span, [...list(done, key), ...list(pending, key)]),

    /** Parts of `span` not loaded for `key` (in flight counts as missing). */
    missing: (key: string, span: DaySpan) => subtract(span, list(done, key)),

    /** A request for `span` went out. */
    begin: (key: string, span: DaySpan) => {
      pending.set(key, [...list(pending, key), span]);
    },

    /**
     * The request for `span` settled: `loaded` adds `covers` (default `span`)
     * to the covered days; otherwise it can be asked again. `covers` is wider
     * when the request was open-ended (OPEN_MIN / OPEN_MAX), so days outside
     * the track it already returned aren't asked again when the track grows.
     */
    finish: (key: string, span: DaySpan, loaded: boolean, covers: DaySpan = span) => {
      pending.set(key, list(pending, key).filter((s) => s !== span));
      if (loaded) done.set(key, normalize([...list(done, key), covers]));
    },

    /**
     * Forget loaded days outside `keep`, in every category, after their events
     * were dropped from memory: they are gaps again, fetched if the view
     * returns. In-flight and too-many records are left alone.
     */
    retain: (keep: DaySpan) => {
      for (const [key, spans] of done) {
        done.set(
          key,
          spans.flatMap(([s, e]): DaySpan[] => {
            const a = Math.max(s, keep[0]);
            const b = Math.min(e, keep[1]);
            return a <= b ? [[a, b]] : [];
          }),
        );
      }
    },

    markTooMany: (key: string, span: DaySpan, count: number) => {
      tooMany.set(key, [...list(tooMany, key), { span, count }]);
    },

    /** Count of a recorded too-many span inside `span` (so `span` is over the guard too), or null. */
    tooManyWithin: (key: string, span: DaySpan) =>
      list(tooMany, key).find((t) => contains(span, t.span))?.count ?? null,

    /** Largest recorded too-many count overlapping `span`, or null. */
    tooManyOverlapping: (key: string, span: DaySpan) => {
      const hits = list(tooMany, key).filter((t) => overlaps(span, t.span));
      return hits.length ? Math.max(...hits.map((t) => t.count)) : null;
    },

    /** Every in-flight span, across categories, joined. */
    pendingSpans: () => normalize([...pending.values()].flat()),
  };
}

export type Coverage = ReturnType<typeof createCoverage>;
