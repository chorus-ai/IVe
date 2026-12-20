import { useCallback, useEffect } from 'react';
import { useAppDispatch, useAppSelector } from '../../../hooks/redux';
import { addSavedCohort, removeSavedCohort, showIveAlert } from '../store';
import { makeSavedCohort, writeSavedCohorts, type SavedCohort } from '../api/savedCohorts';
import type { AgentCall } from '../api/agent';

/**
 * Cohort definitions saved in this browser (see api/savedCohorts.ts). The
 * list lives in the ive slice; every change is mirrored to localStorage so it
 * survives a reload.
 */
export function useSavedCohorts() {
  const dispatch = useAppDispatch();
  const savedCohorts = useAppSelector((s) => s.ive.savedCohorts);

  useEffect(() => {
    writeSavedCohorts(savedCohorts);
  }, [savedCohorts]);

  /** Save a request as a cohort definition; null when its table can't define a cohort. */
  const saveCohort = useCallback(
    (call: AgentCall, name: string, description = ''): SavedCohort | null => {
      const cohort = makeSavedCohort(call, name, description);
      if (!cohort) return null;
      dispatch(addSavedCohort(cohort));
      dispatch(showIveAlert({ message: `Saved cohort "${cohort.name}"`, severity: 'success' }));
      return cohort;
    },
    [dispatch],
  );

  const removeCohort = useCallback((id: string) => dispatch(removeSavedCohort(id)), [dispatch]);

  const getCohort = useCallback((id: string | undefined) => savedCohorts.find((c) => c.id === id), [savedCohorts]);

  return { savedCohorts, saveCohort, removeCohort, getCohort };
}
