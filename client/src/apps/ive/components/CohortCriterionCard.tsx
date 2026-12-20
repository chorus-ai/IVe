import React from 'react';
import { domainOf, type CohortItem } from '../hooks/useCohortBuilder';
import ConceptPicker from './ConceptPicker';

interface Props {
  item: CohortItem;
  onChange: (patch: Partial<CohortItem>) => void;
  onRemove: () => void;
}

/**
 * One cohort criterion (inclusion or exclusion): concepts from one domain
 * (searched in that table/column only, so every hit occurs in the data) and
 * optional dates. Which section it sits in decides include vs exclude.
 */
const CohortCriterionCard: React.FC<Props> = ({ item, onChange, onRemove }) => {
  const domain = domainOf(item.domainKey)!;
  const tone = item.exclude
    ? 'border-rose-200 dark:border-rose-900/50 bg-rose-50/40 dark:bg-rose-950/10'
    : 'border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/40 dark:bg-emerald-950/10';

  return (
    <div className={`rounded-2xl border ${tone} p-4 space-y-3`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <span className="material-symbols-outlined text-slate-500">{domain.icon}</span>
          <span className="text-sm font-bold text-slate-900 dark:text-white">{domain.label}</span>
          <span className="text-[10px] font-mono text-slate-400 truncate">
            {domain.table}.{domain.conceptColumn}
          </span>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <button
            onClick={() => onChange({ exclude: !item.exclude })}
            className="text-[11px] font-semibold text-slate-500 hover:text-primary flex items-center gap-0.5"
            title={item.exclude ? 'Make this an inclusion criterion' : 'Make this an exclusion criterion'}
          >
            <span className="material-symbols-outlined text-sm">swap_vert</span>
            {item.exclude ? 'Move to inclusion' : 'Move to exclusion'}
          </button>
          <button
            onClick={onRemove}
            className="material-symbols-outlined text-slate-400 hover:text-rose-500"
            aria-label="Remove criterion"
          >
            delete
          </button>
        </div>
      </div>

      <ConceptPicker domain={domain} value={item.concepts} onChange={(concepts) => onChange({ concepts })} />

      {/* Optional date range */}
      {domain.dateColumn && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
          <span className="text-slate-500">Recorded between</span>
          <input
            type="date"
            value={item.dateFrom}
            onChange={(e) => onChange({ dateFrom: e.target.value })}
            className="rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs"
          />
          <span>and</span>
          <input
            type="date"
            value={item.dateTo}
            onChange={(e) => onChange({ dateTo: e.target.value })}
            className="rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs"
          />
          <span className="text-[10px] font-mono text-slate-400">{domain.dateColumn}</span>
          {(item.dateFrom || item.dateTo) && (
            <button onClick={() => onChange({ dateFrom: '', dateTo: '' })} className="text-[11px] text-slate-500 hover:text-rose-500">
              clear dates
            </button>
          )}
        </div>
      )}
    </div>
  );
};

export default CohortCriterionCard;
