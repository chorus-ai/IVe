import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSavedCohorts } from '../hooks/useSavedCohorts';
import { countSavedCohort, timeRangeOf } from '../api/savedCohorts';

/**
 * Cohort definitions saved in this browser, above the OMOP cohort_definition
 * table in the Cohort Explorer. Hidden when there are none.
 */
const SavedCohortsList: React.FC<{ search: string }> = ({ search }) => {
  const navigate = useNavigate();
  const { savedCohorts, removeCohort } = useSavedCohorts();
  const [counts, setCounts] = useState<Record<string, number | null>>({});

  const query = search.trim().toLowerCase();
  const shown = query ? savedCohorts.filter((c) => c.name.toLowerCase().includes(query)) : savedCohorts;

  // Members are found by re-running each cohort's request, so the counts are live.
  useEffect(() => {
    let cancelled = false;
    savedCohorts.forEach((c) => {
      if (counts[c.id] !== undefined) return;
      countSavedCohort(c)
        .then((n) => !cancelled && setCounts((prev) => ({ ...prev, [c.id]: n })))
        .catch(() => !cancelled && setCounts((prev) => ({ ...prev, [c.id]: null })));
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedCohorts]);

  if (!shown.length) return null;

  return (
    <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden mb-8">
      <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
        <h3 className="text-lg font-bold text-slate-900 dark:text-white">Saved cohorts</h3>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Saved from agent results in this browser only. Each one re-runs its request, so its patients reflect the
          current data.
        </p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="bg-slate-50/50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800">
              <th className="px-6 py-3 text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-widest">Name</th>
              <th className="px-6 py-3 text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-widest text-center">Subject Count</th>
              <th className="px-6 py-3 text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-widest">Criteria</th>
              <th className="px-6 py-3 text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-widest">Saved</th>
              <th className="px-6 py-3 text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-widest text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {shown.map((c) => {
              const count = counts[c.id];
              const inclusion = c.body.criteria.filter((x) => !x.exclude).length;
              const exclusion = c.body.criteria.length - inclusion;
              const range = c.timeRange ?? timeRangeOf(c.body);
              return (
                <tr key={c.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/30 transition-colors">
                  <td className="px-6 py-3">
                    <div className="flex flex-col">
                      <span className="text-sm font-semibold text-slate-700 dark:text-slate-200">{c.name}</span>
                      {c.description && (
                        <span className="text-xs text-slate-500 dark:text-slate-400 line-clamp-1">{c.description}</span>
                      )}
                    </div>
                  </td>
                  <td className="px-6 py-3 whitespace-nowrap text-center">
                    <span className="text-sm font-bold text-primary bg-primary/5 px-2 py-1 rounded-md">
                      {count === undefined ? '...' : count === null ? '—' : count.toLocaleString()}
                    </span>
                  </td>
                  <td className="px-6 py-3 whitespace-nowrap text-xs text-slate-500 dark:text-slate-400">
                    {inclusion} inclusion{exclusion ? ` · ${exclusion} exclusion` : ''}
                    {inclusion > 1 ? ` · match ${c.body.match}` : ''}
                    {range && (
                      <div className="font-mono text-[11px] text-slate-400 dark:text-slate-500">
                        {range.start ?? '…'} → {range.end ?? '…'}
                      </div>
                    )}
                  </td>
                  <td className="px-6 py-3 whitespace-nowrap text-sm text-slate-600 dark:text-slate-400">{c.savedAt}</td>
                  <td className="px-6 py-3 whitespace-nowrap text-right">
                    <div className="flex items-center justify-end gap-2">
                      <button
                        onClick={() => navigate(`/ive/cohort/${c.id}`)}
                        className="p-1.5 text-slate-400 hover:text-primary hover:bg-primary/5 rounded-lg transition-all"
                        aria-label={`Open ${c.name}`}
                      >
                        <span className="material-symbols-outlined text-lg">visibility</span>
                      </button>
                      <button
                        onClick={() => removeCohort(c.id)}
                        className="p-1.5 text-slate-400 hover:text-rose-500 hover:bg-rose-500/5 rounded-lg transition-all"
                        aria-label={`Delete ${c.name}`}
                        title="Delete this saved cohort"
                      >
                        <span className="material-symbols-outlined text-lg">delete</span>
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default SavedCohortsList;
