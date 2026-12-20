import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { AgentCall } from '../api/agent';
import AgentCallCard from '../components/AgentCallCard';
import CohortCriterionCard from '../components/CohortCriterionCard';
import { COHORT_DOMAINS, useCohortBuilder, type CohortItem, type CohortMatch } from '../hooks/useCohortBuilder';

/**
 * /ive/cohort/build: find patients from inclusion and exclusion criteria
 * across OMOP tables ("sepsis AND norepinephrine, excluding liver failure").
 * Runs POST /api/omop/person/cohort-search — the endpoint the agent's cohort
 * calls use — and shows results in the same card.
 */

/** Domain buttons that add a criterion to one section. */
const AddDomain: React.FC<{ onAdd: (key: string) => void; tone: 'include' | 'exclude' }> = ({ onAdd, tone }) => (
  <div className="flex flex-wrap gap-2">
    {COHORT_DOMAINS.map((d) => (
      <button
        key={d.key}
        onClick={() => onAdd(d.key)}
        className={`flex items-center gap-1 px-3 py-1.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-full text-xs font-semibold text-slate-600 dark:text-slate-300 transition-colors ${
          tone === 'include' ? 'hover:border-emerald-400 hover:text-emerald-700' : 'hover:border-rose-400 hover:text-rose-700'
        }`}
      >
        <span className="material-symbols-outlined text-sm">{d.icon}</span>
        {d.label}
        <span className="material-symbols-outlined text-sm">add</span>
      </button>
    ))}
  </div>
);

const CohortBuilder: React.FC = () => {
  const navigate = useNavigate();
  const cohort = useCohortBuilder();
  const [run, setRun] = useState<{ call: AgentCall; id: number } | null>(null);

  const current = cohort.toCall();
  const stale = !!run && JSON.stringify(run.call.body) !== JSON.stringify(current?.body);
  const inclusion = cohort.items.filter((i) => !i.exclude);
  const exclusion = cohort.items.filter((i) => i.exclude);

  const cards = (items: CohortItem[], joiner: string) =>
    items.map((item, i) => (
      <div key={item.id}>
        {i > 0 && <p className="text-[10px] font-black uppercase tracking-widest text-slate-400 my-1.5 pl-2">{joiner}</p>}
        <CohortCriterionCard
          item={item}
          onChange={(patch) => cohort.updateCriterion(item.id, patch)}
          onRemove={() => cohort.removeCriterion(item.id)}
        />
      </div>
    ));

  return (
    <div className="flex flex-col flex-1 min-h-0 w-full bg-slate-50 dark:bg-slate-950">
      <main className="flex-1 min-h-0 p-8 overflow-auto custom-scrollbar">
        <div className="max-w-5xl mx-auto space-y-6">
          <header className="flex items-start gap-3">
            <button
              onClick={() => navigate('/ive/cohort')}
              className="mt-1 p-1.5 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-400"
              aria-label="Back to Cohort Explorer"
            >
              <span className="material-symbols-outlined">arrow_back</span>
            </button>
            <div>
              <h2 className="text-3xl font-bold text-slate-900 dark:text-white mb-1">Build a cohort</h2>
              <p className="text-slate-500 dark:text-slate-400 text-sm max-w-2xl">
                Define who is in the cohort with inclusion and exclusion criteria. A patient is counted once,
                however many of their records match.
              </p>
            </div>
          </header>

          {/* Inclusion */}
          <section className="rounded-2xl border border-emerald-200 dark:border-emerald-900/50 bg-white dark:bg-slate-900 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <span className="material-symbols-outlined text-emerald-600">add_circle</span>
                  Inclusion criteria
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Patients must have a matching record for{' '}
                  {inclusion.length > 1 ? (cohort.match === 'all' ? 'all of these' : 'at least one of these') : 'this'}.
                </p>
              </div>
              {inclusion.length > 1 && (
                <div className="flex rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden text-xs font-bold">
                  {(['all', 'any'] as CohortMatch[]).map((m) => (
                    <button
                      key={m}
                      onClick={() => cohort.setMatch(m)}
                      className={`px-3 py-1.5 ${
                        cohort.match === m
                          ? 'bg-primary text-white'
                          : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      {m === 'all' ? 'Match all (AND)' : 'Match any (OR)'}
                    </button>
                  ))}
                </div>
              )}
            </div>
            {cards(inclusion, cohort.match === 'any' ? 'or' : 'and')}
            <div>
              <p className="text-[11px] font-bold uppercase tracking-widest text-slate-400 mb-2">
                {inclusion.length ? 'Add another inclusion criterion' : 'Add an inclusion criterion, e.g. Condition → sepsis'}
              </p>
              <AddDomain tone="include" onAdd={(key) => cohort.addCriterion(key, false)} />
            </div>
          </section>

          {/* Exclusion */}
          <section className="rounded-2xl border border-rose-200 dark:border-rose-900/50 bg-white dark:bg-slate-900 p-5 space-y-4">
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <span className="material-symbols-outlined text-rose-600">do_not_disturb_on</span>
                Exclusion criteria
                <span className="text-xs font-normal text-slate-400">optional</span>
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Patients with a matching record for any of these are left out. "No record" means none recorded in
                this dataset.
              </p>
            </div>
            {cards(exclusion, 'or')}
            <div>
              <p className="text-[11px] font-bold uppercase tracking-widest text-slate-400 mb-2">
                {exclusion.length ? 'Add another exclusion criterion' : 'Add an exclusion criterion, e.g. Drug → norepinephrine'}
              </p>
              <AddDomain tone="exclude" onAdd={(key) => cohort.addCriterion(key, true)} />
            </div>
          </section>

          {cohort.items.length > 0 && (
            <section className="space-y-3">
              <div className="flex flex-wrap items-center gap-4">
                <button
                  onClick={() => current && setRun({ call: current, id: Date.now() })}
                  className="bg-primary hover:bg-primary/90 text-white px-5 py-2.5 rounded-xl font-bold flex items-center gap-2 transition-all active:scale-95 shadow-lg shadow-primary/20"
                >
                  <span className="material-symbols-outlined">person_search</span>
                  {run ? 'Find again' : 'Find patients'}
                </button>
                <button
                  onClick={() => {
                    cohort.clear();
                    setRun(null);
                  }}
                  className="text-sm font-semibold text-slate-500 hover:text-rose-500"
                >
                  Clear all
                </button>
                {stale && <span className="text-xs text-amber-600">Criteria changed since the last search.</span>}
              </div>
              {run && <AgentCallCard key={run.id} call={run.call} />}
            </section>
          )}
        </div>
      </main>
    </div>
  );
};

export default CohortBuilder;
