import React, { useEffect, useState } from 'react';
import { useAppDispatch, useAppSelector } from '../../../../../hooks/redux';
import { getOmopRows, type OmopTabularResponse } from '../../../api/omop';
import { loadConcept } from '../../../api/concepts';
import type { WidgetComponentProps } from '../types';
import { CohortWidgetConfig, personOf } from '../person-demographics/settings';

type Row = Record<string, unknown>;

const firstRow = (res: OmopTabularResponse | null): Row | null => {
  const r = res?.rows?.[0];
  if (!r || !res?.header) return null;
  return Object.fromEntries(res.header.map((h, i) => [h, r[i]]));
};

const present = (v: unknown) => (v == null || v === '' ? null : String(v));

/** "Mar 4, 1951" when month and day are recorded, else just the year. */
const dateOfBirth = (p: Row | null) => {
  const y = Number(p?.year_of_birth);
  if (!y) return null;
  const m = Number(p?.month_of_birth);
  const d = Number(p?.day_of_birth);
  if (!m || !d) return String(y);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(undefined, {
    year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC',
  });
};

/**
 * A patient-profile-style row of fields from the OMOP person (and death)
 * row: date of birth, gender, race, ethnicity and death. Source
 * values win over concept names. Demographics only — Patient Profile adds
 * visits, last activity and allergies.
 */
const PersonCardWidget: React.FC<WidgetComponentProps<CohortWidgetConfig>> = ({
  title, config, isEditMode, onRemove, onEdit,
}) => {
  const personId = personOf(config);
  const dispatch = useAppDispatch();
  const concepts = useAppSelector((s) => s.ive.concepts);
  const [person, setPerson] = useState<Row | null>(null);
  const [death, setDeath] = useState<Row | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    Promise.all([
      getOmopRows('person', { page: 1, pageSize: 1 }, { person_id: personId }),
      getOmopRows('death', { page: 1, pageSize: 1 }, { person_id: personId }).catch(() => null),
    ])
      .then(([p, d]) => {
        if (cancelled) return;
        setPerson(firstRow(p));
        setDeath(firstRow(d));
      })
      .catch(() => !cancelled && setPerson(null))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [personId]);

  useEffect(() => {
    if (!person) return;
    for (const col of ['gender_concept_id', 'race_concept_id', 'ethnicity_concept_id']) {
      loadConcept(dispatch, person[col] as any, concepts);
    }
  }, [person, concepts, dispatch]);

  const label = (kind: 'gender' | 'race' | 'ethnicity') =>
    present(person?.[`${kind}_source_value`]) ??
    present(concepts.byId[String(person?.[`${kind}_concept_id`])]?.concept_name);

  const deathDate = present(death?.death_date);
  const fields = [
    { label: 'DOB', value: dateOfBirth(person) },
    { label: 'Gender', value: label('gender') },
    { label: 'Race', value: label('race') },
    { label: 'Ethnicity', value: label('ethnicity') },
  ];

  return (
    <div
      className={`bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden ${
        isEditMode ? 'ring-1 ring-slate-300 dark:ring-slate-700/50' : ''
      }`}
    >
      {isEditMode && (
        <div className="flex items-center justify-between px-4 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-700/30">
          <span className="material-symbols-outlined text-slate-400 dark:text-slate-500 cursor-grab active:cursor-grabbing hover:text-primary">
            drag_indicator
          </span>
          <div className="flex items-center gap-1">
            <button
              onClick={(e) => { e.stopPropagation(); onEdit?.(); }}
              className="p-1 hover:bg-slate-200 dark:hover:bg-slate-700 rounded text-slate-400 dark:text-slate-500 hover:text-slate-600 dark:hover:text-slate-300"
              aria-label={`Settings for ${title}`}
            >
              <span className="material-symbols-outlined text-lg">settings</span>
            </button>
            <button
              onClick={(e) => { e.stopPropagation(); onRemove?.(); }}
              className="p-1 hover:bg-red-50 dark:hover:bg-red-900/20 rounded text-slate-400 dark:text-slate-500 hover:text-red-500 dark:hover:text-red-400"
              aria-label={`Remove ${title}`}
            >
              <span className="material-symbols-outlined text-lg">close</span>
            </button>
          </div>
        </div>
      )}

      <div className="px-5 py-4">
        {loading ? (
          <p className="text-xs text-slate-400">Loading…</p>
        ) : !person ? (
          <p className="text-xs text-slate-400">No person record found for #{String(personId)}.</p>
        ) : (
          <dl className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-6">
            {fields.map((f) => (
              <div key={f.label}>
                <dt className="text-[9px] font-bold text-slate-400 dark:text-slate-500 uppercase tracking-widest mb-1">{f.label}</dt>
                <dd className="text-xs font-semibold text-slate-800 dark:text-white">
                  {f.value ?? <span className="text-slate-400 font-normal">—</span>}
                </dd>
              </div>
            ))}
            <div>
              <dt className="text-[9px] font-bold text-slate-400 dark:text-slate-500 uppercase tracking-widest mb-1">Death</dt>
              <dd className="text-xs font-semibold">
                {deathDate ? (
                  <span className="px-1.5 py-0.5 bg-red-500/10 text-red-500 text-xs rounded border border-red-500/20">{deathDate}</span>
                ) : (
                  <span className="text-slate-400 font-normal">—</span>
                )}
              </dd>
            </div>
          </dl>
        )}
      </div>
    </div>
  );
};

export default PersonCardWidget;
