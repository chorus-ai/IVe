import { useCallback, useEffect, useState } from 'react';
import { useAppDispatch, useAppSelector } from '../../../hooks/redux';
import { getOmopRows } from '../api/omop';
import { loadConcept } from '../api/concepts';

export interface PersonVisit {
  /** visit_concept_id (Inpatient, Outpatient, ER…), or null. */
  typeId: string | null;
  /** YYYY-MM-DD. */
  start: string;
  end: string;
}

/**
 * One subject's visits, visit_occurrence_id → type and dates, so an event row
 * (which carries visit_occurrence_id) can say which visit it belongs to.
 * One request per subject: pageSize 0 is unbounded, which the server allows
 * for a request scoped to one person_id. Visit type names load into the
 * shared concept cache.
 *
 * `visitLabel(id)` → "Inpatient Visit · 2022-07-08 → 2022-07-15", "visit <id>"
 * while the visits load or for an id not among them, null for no id.
 */
export function usePersonVisits(personId: string | number | null | undefined) {
  const dispatch = useAppDispatch();
  const conceptsState = useAppSelector((s) => s.ive.concepts);
  const [visits, setVisits] = useState<Map<string, PersonVisit>>(new Map());

  useEffect(() => {
    setVisits(new Map());
    if (personId == null || personId === '') return;
    let cancelled = false;
    getOmopRows('visit_occurrence', { page: 1, pageSize: 0 }, { person_id: personId })
      .then((res) => {
        if (cancelled) return;
        const col = (name: string) => res.header.indexOf(name);
        const idI = col('visit_occurrence_id');
        const typeI = col('visit_concept_id');
        const sI = col('visit_start_date');
        const eI = col('visit_end_date');
        const next = new Map<string, PersonVisit>();
        for (const row of res.rows) {
          const t = row[typeI];
          next.set(String(row[idI]), {
            typeId: t == null || t === '' ? null : String(t),
            start: String(row[sI] ?? '').slice(0, 10),
            end: String(row[eI] ?? '').slice(0, 10),
          });
        }
        setVisits(next);
      })
      .catch((e: Error) => console.warn('[ive] visit_occurrence lookup failed:', e.message));
    return () => {
      cancelled = true;
    };
  }, [personId]);

  // Visit type names, once the visits are in.
  useEffect(() => {
    visits.forEach((v) => v.typeId && loadConcept(dispatch, v.typeId, conceptsState));
  }, [visits, conceptsState, dispatch]);

  const visitLabel = useCallback(
    (visitId: unknown): string | null => {
      if (visitId == null || visitId === '') return null;
      const v = visits.get(String(visitId));
      if (!v) return `visit ${visitId}`;
      const type = v.typeId ? conceptsState.byId[v.typeId]?.concept_name ?? `concept ${v.typeId}` : 'Visit';
      const dates = v.end && v.end !== v.start ? `${v.start} → ${v.end}` : v.start;
      return `${type} · ${dates}`;
    },
    [visits, conceptsState.byId],
  );

  return { visits, visitLabel };
}
