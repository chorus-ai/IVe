import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import WidgetGrid from './widgets/WidgetGrid';
import { getWidget } from './widgets/registry';
import { useSavedLayouts } from '../hooks/useLayouts';
import type { DashboardLayout } from './widgets/types';

const LAYOUT_PREF_KEY = 'ive.subjectView.layoutId';
const DEFAULT_LAYOUT_ID = 'l-subject-event-timeline';

/** A layout can host a subject when every widget is person-scoped (accepts the personId override). */
const isSubjectLayout = (layout: DashboardLayout) =>
  layout.widgets.length > 0 && layout.widgets.every((w) => getWidget(w.type)?.category === 'person');

/**
 * The subject view's layout choice. `?layout=<id>` in the URL wins, then the
 * last choice (localStorage), then the default — and the URL is kept in sync,
 * so a subject link reopens exactly the view it was copied from.
 */
export function useSubjectLayout() {
  const layouts = useSavedLayouts();
  const subjectLayouts = useMemo(() => layouts.filter(isSubjectLayout), [layouts]);
  const [searchParams, setSearchParams] = useSearchParams();

  const [layoutId, setLayoutId] = useState<string>(
    () => searchParams.get('layout') ?? localStorage.getItem(LAYOUT_PREF_KEY) ?? DEFAULT_LAYOUT_ID
  );
  const layout =
    subjectLayouts.find((l) => l.id === layoutId) ??
    subjectLayouts.find((l) => l.id === DEFAULT_LAYOUT_ID) ??
    subjectLayouts[0];

  const urlLayout = searchParams.get('layout');
  useEffect(() => {
    if (layout && urlLayout !== layout.id) {
      setSearchParams((p) => { p.set('layout', layout.id); return p; }, { replace: true });
    }
  }, [layout, urlLayout, setSearchParams]);

  const selectLayout = (id: string) => {
    setLayoutId(id);
    localStorage.setItem(LAYOUT_PREF_KEY, id);
  };

  return { subjectLayouts, layout, selectLayout };
}

interface CohortSubjectViewProps {
  /** Passed to the widgets; decides whether demo imaging/waveform data shows. */
  cohortDefinitionId: string;
  personId: string;
  startDate: string;
  endDate: string;
  layout?: DashboardLayout;
  subjectLayouts: DashboardLayout[];
  onSelectLayout: (id: string) => void;
}

const CohortSubjectView: React.FC<CohortSubjectViewProps> = ({
  cohortDefinitionId, personId, startDate, endDate, layout, subjectLayouts, onSelectLayout,
}) => {
  return (
    <div className="flex-grow overflow-auto custom-scrollbar p-8 bg-slate-50 dark:bg-slate-950">
      <div className="w-full space-y-6">
        <div className="flex items-center justify-end gap-2">
          <span className="text-[10px] font-bold text-slate-400 dark:text-slate-500 uppercase tracking-widest">Layout</span>
          <select
            value={layout?.id ?? ''}
            onChange={(e) => onSelectLayout(e.target.value)}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-1.5 text-xs font-bold text-slate-700 dark:text-slate-200 focus:ring-2 focus:ring-primary/50 outline-none"
          >
            {subjectLayouts.map((l) => (
              <option key={l.id} value={l.id}>{l.name}</option>
            ))}
          </select>
        </div>

        {layout ? (
          <WidgetGrid widgets={layout.widgets} overrides={{ cohortDefinitionId, personId, startDate, endDate }} />
        ) : (
          <p className="text-sm text-slate-500 dark:text-slate-400 italic text-center py-12">
            No subject layouts available. Build one in the Workspace using person-scoped widgets.
          </p>
        )}

        <div className="text-center py-6">
          <p className="text-[10px] text-slate-400 uppercase tracking-widest font-bold">
            Longitudinal Patient Identification · OMOP-CDM v5.4 · person {personId}
          </p>
        </div>
      </div>
    </div>
  );
};

export default CohortSubjectView;
