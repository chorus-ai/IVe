import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

/**
 * The annotation work for one cohort: every draft and submitted form,
 * keyed by protocol × subject episode. Lives above the drawer (in
 * CohortDetail) so it survives subject switches, and can be saved in this
 * browser, exported to a JSON file and imported again to continue.
 *
 * There is no annotation API yet, so the browser save and the file are the
 * only places the work is kept.
 */

export type Answer = string | string[];

export interface AnnotationRecord {
  key: string;
  protocolId: string;
  protocolName: string;
  protocolVersion: string;
  personId: string;
  startDate: string;
  endDate: string;
  /** Field id → answer. */
  answers: Record<number, Answer>;
  /** Field id → label, so an export reads on its own. */
  labels: Record<number, string>;
  status: 'draft' | 'submitted';
  updatedAt: string;
  submittedAt?: string;
  /** What the annotation refers back to (view URL, layout, API calls), captured at submit. */
  source?: unknown;
}

export interface RecordMeta {
  protocolId: string;
  protocolName: string;
  protocolVersion: string;
  personId: string;
  startDate: string;
  endDate: string;
}

const FORMAT = 'ive-annotations';
const VERSION = 1;

export const recordKey = (protocolId: string, personId: string, startDate: string) =>
  `${protocolId}:${personId}:${startDate}`;

const storageKey = (cohortId: string) => `ive.annotations.${cohortId}`;

const loadSaved = (cohortId: string): Record<string, AnnotationRecord> => {
  try {
    const raw = localStorage.getItem(storageKey(cohortId));
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
};

const writeSaved = (cohortId: string, records: Record<string, AnnotationRecord>) => {
  try {
    localStorage.setItem(storageKey(cohortId), JSON.stringify(records));
    return true;
  } catch {
    return false;
  }
};

const download = (filename: string, text: string) => {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
};

export function useAnnotationSession(cohortId: string) {
  const [records, setRecords] = useState<Record<string, AnnotationRecord>>(() => loadSaved(cohortId));
  // The state last written to the browser or to a file; anything else is unsaved.
  const [clean, setClean] = useState(() => JSON.stringify(records));

  useEffect(() => {
    const saved = loadSaved(cohortId);
    setRecords(saved);
    setClean(JSON.stringify(saved));
  }, [cohortId]);

  const snapshot = useMemo(() => JSON.stringify(records), [records]);
  const dirty = snapshot !== clean;

  const list = useMemo(
    () => Object.values(records).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    [records]
  );
  const collected = useMemo(() => list.filter((r) => r.status === 'submitted'), [list]);
  const drafts = useMemo(() => list.filter((r) => r.status === 'draft'), [list]);

  const setAnswer = useCallback((meta: RecordMeta, fieldId: number, label: string, value: Answer) => {
    const key = recordKey(meta.protocolId, meta.personId, meta.startDate);
    setRecords((all) => {
      const prev = all[key];
      return {
        ...all,
        [key]: {
          ...meta,
          key,
          answers: { ...prev?.answers, [fieldId]: value },
          labels: { ...prev?.labels, [fieldId]: label },
          // Editing a submitted form reopens it; it has to be submitted again.
          status: 'draft',
          updatedAt: new Date().toISOString(),
          source: prev?.source,
        },
      };
    });
  }, []);

  const submit = useCallback((key: string, source: unknown) => {
    setRecords((all) => {
      const prev = all[key];
      if (!prev) return all;
      const now = new Date().toISOString();
      return { ...all, [key]: { ...prev, status: 'submitted', submittedAt: now, updatedAt: now, source } };
    });
  }, []);

  const remove = useCallback((key: string) => {
    setRecords((all) => {
      const { [key]: _gone, ...rest } = all;
      return rest;
    });
  }, []);

  const save = useCallback(() => {
    const ok = writeSaved(cohortId, records);
    if (ok) setClean(snapshot);
    return ok;
  }, [cohortId, records, snapshot]);

  const exportFile = useCallback(() => {
    const body = {
      format: FORMAT,
      version: VERSION,
      cohortDefinitionId: cohortId,
      exportedAt: new Date().toISOString(),
      annotations: list,
    };
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
    download(`ive-annotations-cohort-${cohortId}-${stamp}.json`, JSON.stringify(body, null, 2));
    setClean(snapshot);
  }, [cohortId, list, snapshot]);

  /** Merge an exported file into the session; the newer copy of a record wins. */
  const importFile = useCallback(
    async (file: File): Promise<{ imported: number } | { error: string }> => {
      let body: any;
      try {
        body = JSON.parse(await file.text());
      } catch {
        return { error: 'Not a JSON file' };
      }
      if (body?.format !== FORMAT || !Array.isArray(body.annotations)) {
        return { error: 'Not an IVe annotation export' };
      }
      if (String(body.cohortDefinitionId) !== String(cohortId)) {
        return { error: `This file is for cohort ${body.cohortDefinitionId}, not ${cohortId}` };
      }
      const incoming = (body.annotations as AnnotationRecord[]).filter((r) => r?.key && r.answers);
      setRecords((all) => {
        const next = { ...all };
        for (const r of incoming) {
          if (!next[r.key] || next[r.key].updatedAt < r.updatedAt) next[r.key] = r;
        }
        return next;
      });
      return { imported: incoming.length };
    },
    [cohortId]
  );

  // Set synchronously: "leave without saving" navigates in the same tick, so
  // the unmount below can run before a re-render would clear `dirty`.
  const discarded = useRef(false);

  /** Treat the current work as handled (the annotator chose to leave without saving). */
  const discardChanges = useCallback(() => {
    discarded.current = true;
    setClean(snapshot);
  }, [snapshot]);

  // Leaving by a route we can't intercept (browser back/forward) still keeps
  // the work: unsaved changes are written to this browser on unmount.
  const latest = useRef({ dirty, cohortId, records });
  latest.current = { dirty, cohortId, records };
  useEffect(
    () => () => {
      const { dirty: d, cohortId: c, records: r } = latest.current;
      if (d && !discarded.current) writeSaved(c, r);
    },
    []
  );

  return { records, list, collected, drafts, dirty, setAnswer, submit, remove, save, exportFile, importFile, discardChanges };
}

export type AnnotationSession = ReturnType<typeof useAnnotationSession>;
