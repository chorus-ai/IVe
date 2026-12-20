import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAppDispatch, useAppSelector } from '../../../../hooks/redux';
import { showIveAlert } from '../../store';
import { useApiRequestLog } from '../../hooks/useApiRequestLog';
import { Drawer } from '../ui/Drawer';
import { BUILT_IN_PROTOCOLS, type Protocol, type ProtocolField } from './protocols';
import type { DashboardLayout } from '../widgets/types';
import { recordKey, type Answer, type AnnotationRecord, type AnnotationSession } from './useAnnotationSession';

/**
 * Floating "Annotate" button + right-hand drawer for the cohort subject
 * view. The protocols are IVe's built-ins (./protocols — the CADA+ forms,
 * minus diet), overlaid with live CADA+ Form Builder edits where that app is
 * in the build; Sepsis-3 is the default and the annotator can switch protocol from the drawer header.
 *
 * The work itself lives in `session` (useAnnotationSession, owned by
 * CohortDetail): per protocol × subject episode, saved in this browser or
 * exported/imported as JSON so an annotator can stop and continue.
 */

const DEFAULT_PROTOCOL_ID = 'FRM-1804'; // Sepsis-3 Protocol Checklist
const PROTOCOL_PREF_KEY = 'ive.annotation.protocolId';


const readPref = () => {
  try {
    return localStorage.getItem(PROTOCOL_PREF_KEY);
  } catch {
    return null;
  }
};
const writePref = (id: string) => {
  try {
    localStorage.setItem(PROTOCOL_PREF_KEY, id);
  } catch {
    /* preference only */
  }
};

const parseBody = (body: string): unknown => {
  try {
    return JSON.parse(body);
  } catch {
    return body;
  }
};

/**
 * The cadaPlus slice's shape, declared here rather than imported: the IVe and
 * CHoRUS builds ship without the CADA+ app, so nothing here may depend on it.
 */
interface CadaPlusForms {
  forms: { id: string; name: string; description: string; version: string }[];
  formFields: Record<string, ProtocolField[]>;
}

/**
 * IVe's built-in protocols, each replaced by its live CADA+ Form Builder copy
 * where the cadaPlus slice exists (so builder edits show up here). Only the
 * built-in ids are offered, which keeps CADA+-only forms (diet) out.
 */
const withLiveForms = (live?: CadaPlusForms): Protocol[] =>
  BUILT_IN_PROTOCOLS.map((p) => {
    const form = live?.forms.find((f) => f.id === p.id);
    const fields = live?.formFields[p.id];
    return form && fields?.length
      ? { ...p, name: form.name, description: form.description, version: form.version, fields }
      : p;
  });

const isAnswered = (a: Answer | undefined) => (Array.isArray(a) ? a.length > 0 : !!a?.trim());

const inputCls =
  'w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2 text-sm text-slate-800 dark:text-slate-100 focus:border-primary focus:ring-primary';

const pillCls = (on: boolean) =>
  `rounded-lg border px-2 py-1.5 text-xs font-semibold transition-colors ${
    on
      ? 'border-primary bg-primary/10 text-primary'
      : 'border-slate-300 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:border-primary/50'
  }`;

/** Dropdown that opens a checkbox list, for checklist fields shown as a dropdown. */
const MultiSelectDropdown: React.FC<{ options: string[]; picked: string[]; onToggle: (opt: string) => void }> = ({
  options, picked, onToggle,
}) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open]);
  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={`${inputCls} flex items-center justify-between text-left`}
      >
        <span className={`truncate ${picked.length ? '' : 'text-slate-400'}`}>
          {picked.length ? picked.join(', ') : 'Select…'}
        </span>
        <span className="material-symbols-outlined text-lg text-slate-400">{open ? 'expand_less' : 'expand_more'}</span>
      </button>
      {open && (
        <div className="absolute left-0 right-0 top-full z-50 mt-1 max-h-60 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-1 shadow-lg">
          {options.map((opt) => (
            <label key={opt} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800">
              <input
                type="checkbox"
                className="rounded border-slate-300 dark:border-slate-600 text-primary focus:ring-primary"
                checked={picked.includes(opt)}
                onChange={() => onToggle(opt)}
              />
              {opt}
            </label>
          ))}
        </div>
      )}
    </div>
  );
};

const FieldInput: React.FC<{ field: ProtocolField; value: Answer | undefined; onChange: (v: Answer) => void }> = ({
  field, value, onChange,
}) => {
  switch (field.type) {
    case 'choice':
      // One answer whichever way it is shown; display is only presentation.
      if (field.display === 'radio') {
        return (
          <div className="space-y-1.5">
            {field.options?.map((opt) => (
              <label key={opt} className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200 cursor-pointer">
                <input
                  type="radio"
                  name={`field-${field.id}`}
                  className="h-3.5 w-3.5 border-slate-300 text-primary focus:ring-primary"
                  checked={value === opt}
                  onChange={() => onChange(opt)}
                />
                {opt}
              </label>
            ))}
          </div>
        );
      }
      if (field.display === 'dropdown') {
        return (
          <select className={inputCls} value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value)}>
            <option value="">Select…</option>
            {field.options?.map((opt) => (
              <option key={opt} value={opt}>{opt}</option>
            ))}
          </select>
        );
      }
      return (
        <div className="grid grid-cols-2 gap-1.5">
          {field.options?.map((opt) => (
            <button key={opt} type="button" className={pillCls(value === opt)} onClick={() => onChange(value === opt ? '' : opt)}>
              {opt}
            </button>
          ))}
        </div>
      );
    case 'scale':
      // Ordered options in one row, low → high, so the order reads as a scale.
      return (
        <div className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${field.options?.length ?? 1}, minmax(0, 1fr))` }}>
          {field.options?.map((opt) => (
            <button key={opt} type="button" className={pillCls(value === opt)} onClick={() => onChange(value === opt ? '' : opt)}>
              {opt}
            </button>
          ))}
        </div>
      );
    case 'checklist': {
      const picked = Array.isArray(value) ? value : [];
      const toggle = (opt: string) =>
        onChange(picked.includes(opt) ? picked.filter((p) => p !== opt) : [...picked, opt]);
      if (field.display === 'buttons') {
        return (
          <div className="grid grid-cols-2 gap-1.5">
            {field.options?.map((opt) => (
              <button key={opt} type="button" className={pillCls(picked.includes(opt))} onClick={() => toggle(opt)}>
                {opt}
              </button>
            ))}
          </div>
        );
      }
      if (field.display === 'dropdown') {
        return <MultiSelectDropdown options={field.options ?? []} picked={picked} onToggle={toggle} />;
      }
      return (
        <div className="space-y-1.5">
          {field.options?.map((opt) => (
            <label key={opt} className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                className="rounded border-slate-300 dark:border-slate-600 text-primary focus:ring-primary"
                checked={picked.includes(opt)}
                onChange={(e) => onChange(e.target.checked ? [...picked, opt] : picked.filter((p) => p !== opt))}
              />
              {opt}
            </label>
          ))}
        </div>
      );
    }
    case 'date':
      return <input type="date" className={inputCls} value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value)} />;
    case 'numeric':
      return (
        <div className="flex items-center gap-2">
          <input type="number" className={inputCls} value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value)} />
          {field.unit && <span className="text-xs text-slate-500 shrink-0">{field.unit}</span>}
        </div>
      );
    case 'slider': {
      const min = field.min ?? 0;
      const max = field.max ?? 10;
      const answered = value !== undefined && value !== '';
      return (
        <div>
          <div className="flex items-center gap-3">
            <input
              type="range"
              min={min}
              max={max}
              step={field.step ?? 1}
              value={answered ? Number(value) : min}
              onChange={(e) => onChange(e.target.value)}
              className="flex-1 accent-primary"
            />
            <span className={`w-14 shrink-0 text-right text-sm font-semibold ${answered ? 'text-primary' : 'text-slate-400'}`}>
              {answered ? value : '—'}
              {answered && field.unit ? ` ${field.unit}` : ''}
            </span>
          </div>
          <div className="mt-0.5 flex justify-between text-[10px] text-slate-400">
            <span>{min}</span>
            <span>{max}</span>
          </div>
        </div>
      );
    }
    case 'text':
      return (
        <textarea rows={3} className={inputCls} placeholder={field.hint} value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value)} />
      );
    default:
      // Image/anatomy/code widgets have no OMOP equivalent here; capture free text.
      return <input type="text" className={inputCls} placeholder={field.hint} value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value)} />;
  }
};

interface AnnotationDrawerProps {
  personId: string;
  cohortDefinitionId: string;
  startDate: string;
  endDate: string;
  /** The subject-view layout the annotator is looking at. */
  layout?: DashboardLayout;
  session: AnnotationSession;
}

const fmtTime = (iso?: string) =>
  iso ? new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';

const AnnotationDrawer: React.FC<AnnotationDrawerProps> = ({ personId, cohortDefinitionId, startDate, endDate, layout, session }) => {
  const dispatch = useAppDispatch();
  const live = useAppSelector((s) => (s as unknown as { cadaPlus?: CadaPlusForms }).cadaPlus);
  const protocols = useMemo(() => withLiveForms(live), [live]);

  const [open, setOpen] = useState(false);
  const [protocolId, setProtocolId] = useState(() => readPref() ?? DEFAULT_PROTOCOL_ID);
  const [showCollected, setShowCollected] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  // Scoped by layout too, so switching layouts starts a fresh list.
  const sources = useApiRequestLog(`${cohortDefinitionId}:${personId}:${startDate}:${layout?.id}`);
  // App-relative, so the reference holds on any host (localhost, stage, IVe).
  const viewUrl = `/ive/cohort/${cohortDefinitionId}/subject/${personId}${layout ? `?layout=${layout.id}` : ''}`;

  /** What this annotation refers back to: the view, its layout, and the data calls behind it. */
  const reference = () => ({
    view: viewUrl,
    subject: { cohortDefinitionId, personId, startDate, endDate },
    layout: layout ? { id: layout.id, name: layout.name, widgets: layout.widgets.map((w) => ({ id: w.id, type: w.type, title: w.title })) } : null,
    requests: sources.map(({ method, url, body, status }) => ({ method, url, ...(body ? { body: parseBody(body) } : {}), status })),
  });
  const copyReference = () =>
    navigator.clipboard
      .writeText(JSON.stringify(reference(), null, 2))
      .then(() => dispatch(showIveAlert({ message: 'Source reference copied', severity: 'success' })))
      .catch(() => dispatch(showIveAlert({ message: 'Could not copy to clipboard', severity: 'warning' })));

  const protocol = protocols.find((p) => p.id === protocolId) ?? protocols.find((p) => p.id === DEFAULT_PROTOCOL_ID) ?? protocols[0];
  const fields = protocol?.fields ?? [];
  const key = recordKey(protocol?.id ?? '', personId, startDate);
  const record = session.records[key];
  const answers = record?.answers ?? {};
  const isSubmitted = record?.status === 'submitted';

  const required = fields.filter((f) => f.required);
  const missing = required.filter((f) => !isAnswered(answers[f.id]));
  const answeredCount = fields.filter((f) => isAnswered(answers[f.id])).length;

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const setAnswer = (field: ProtocolField, v: Answer) => {
    if (!protocol) return;
    session.setAnswer(
      { protocolId: protocol.id, protocolName: protocol.name, protocolVersion: protocol.version, personId, startDate, endDate },
      field.id,
      field.label,
      v
    );
  };

  const changeProtocol = (id: string) => {
    setProtocolId(id);
    writePref(id);
  };

  const submit = () => {
    session.submit(key, reference());
    dispatch(showIveAlert({ message: `${protocol?.name} submitted for subject #${personId}`, severity: 'success' }));
  };

  const save = () =>
    dispatch(
      session.save()
        ? showIveAlert({ message: 'Annotation work saved in this browser', severity: 'success' })
        : showIveAlert({ message: 'Could not save in this browser; export instead', severity: 'warning' })
    );

  const onUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const res = await session.importFile(file);
    dispatch(
      'error' in res
        ? showIveAlert({ message: res.error, severity: 'warning' })
        : showIveAlert({ message: `Imported ${res.imported} annotation${res.imported === 1 ? '' : 's'}`, severity: 'success' })
    );
  };

  /** Jump to a collected annotation: its subject, with its protocol selected. */
  const openRecord = (r: AnnotationRecord) => {
    changeProtocol(r.protocolId);
    if (r.personId !== personId) {
      navigate(`/ive/cohort/${cohortDefinitionId}/subject/${r.personId}${layout ? `?layout=${layout.id}` : ''}`);
    }
  };

  const collectedCount = session.collected.length;

  return (
    <>
      {!open && (
        <button
          onClick={() => setOpen(true)}
          className="absolute bottom-6 right-6 z-30 flex h-14 w-14 items-center justify-center rounded-full bg-primary text-white shadow-lg shadow-primary/30 hover:brightness-110 transition"
          aria-label="Open annotation form"
          title="Annotate"
        >
          <span className="material-symbols-outlined text-2xl">{isSubmitted ? 'task_alt' : 'edit_note'}</span>
          {collectedCount > 0 && (
            <span
              className="absolute -top-1 -right-1 flex h-6 min-w-[24px] items-center justify-center rounded-full border-2 border-white dark:border-slate-950 bg-emerald-500 px-1.5 text-[11px] font-bold tabular-nums text-white"
              aria-label={`${collectedCount} annotations collected`}
            >
              {collectedCount}
            </span>
          )}
          {session.dirty && (
            <span className="absolute -bottom-0.5 -left-0.5 h-3 w-3 rounded-full border-2 border-white dark:border-slate-950 bg-amber-400" title="Unsaved annotation work" />
          )}
        </button>
      )}

      <Drawer
        open={open}
        onClose={() => setOpen(false)}
        title="Annotation"
        modal={false}
        widthClass="w-[420px] max-w-[calc(100vw-2rem)]"
        footer={
          <>
              <div className="flex items-center justify-between gap-3">
              <span className="text-[11px] text-slate-500">
                {isSubmitted ? (
                  <span className="font-semibold text-emerald-600">Submitted</span>
                ) : missing.length ? (
                  `${missing.length} required left`
                ) : (
                  `${answeredCount} of ${fields.length} answered`
                )}
              </span>
              <button
                onClick={submit}
                disabled={!protocol || missing.length > 0 || isSubmitted}
                className="flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-xs font-bold text-white disabled:opacity-40 hover:brightness-110"
              >
                <span className="material-symbols-outlined text-base">send</span>
                Submit
              </button>
              </div>
              {protocol && (
                <p className="mt-2 flex items-center gap-1 text-[10px] text-slate-400">
                  <span className="material-symbols-outlined text-xs">dynamic_form</span>
                  Prebuilt with CADA+ Form Builder · {protocol.id} {protocol.version}
                </p>
              )}
              <div className="mt-1 flex items-center gap-1 text-[10px]" title="Source: the view this annotation refers to">
                <span className="material-symbols-outlined text-xs text-slate-400">link</span>
                <a href={viewUrl} target="_blank" rel="noreferrer" className="min-w-0 truncate font-mono text-primary hover:underline">
                  {viewUrl}
                </a>
                <button
                  type="button"
                  onClick={copyReference}
                  title="Copy source reference (JSON)"
                  className="shrink-0 p-0.5 rounded text-slate-400 hover:text-primary hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <span className="material-symbols-outlined text-xs">content_copy</span>
                </button>
              </div>
          </>
        }
      >
        <div className="flex h-full flex-col">
          {/* Protocol + collected work stay put; only the form scrolls. */}
          <div className="shrink-0 border-b border-slate-200 dark:border-slate-800 px-5 pb-4">

              <div className="mt-3 rounded-lg border border-slate-200 dark:border-slate-800">
                <div className="flex items-center gap-1 px-3 py-2">
                  <button
                    type="button"
                    onClick={() => setShowCollected((v) => !v)}
                    className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-xs text-slate-600 dark:text-slate-300"
                    aria-expanded={showCollected}
                  >
                    <span className="material-symbols-outlined text-base text-emerald-500">task_alt</span>
                    <span className="font-bold">{collectedCount} collected</span>
                    <span className="text-slate-400">· {session.drafts.length} in progress</span>
                    {session.dirty && <span className="ml-1 rounded bg-amber-400/15 px-1 text-[10px] font-bold text-amber-600">unsaved</span>}
                    <span className="material-symbols-outlined ml-auto text-base text-slate-400">{showCollected ? 'expand_less' : 'expand_more'}</span>
                  </button>
                  <button type="button" onClick={save} title="Save in this browser" className="p-1 rounded text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-primary">
                    <span className="material-symbols-outlined text-lg">save</span>
                  </button>
                  <button type="button" onClick={session.exportFile} disabled={!session.list.length} title="Download annotations (JSON)" className="p-1 rounded text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-primary disabled:opacity-30">
                    <span className="material-symbols-outlined text-lg">download</span>
                  </button>
                  <button type="button" onClick={() => fileInput.current?.click()} title="Upload annotations (JSON) to continue" className="p-1 rounded text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-primary">
                    <span className="material-symbols-outlined text-lg">upload</span>
                  </button>
                  <input ref={fileInput} type="file" accept="application/json,.json" className="hidden" onChange={onUpload} />
                </div>
                {showCollected && (
                  <ul className="max-h-48 overflow-y-auto custom-scrollbar border-t border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
                    {session.list.length === 0 ? (
                      <li className="px-3 py-2 text-[11px] text-slate-400">Nothing yet. Submitted forms appear here.</li>
                    ) : (
                      session.list.map((r) => {
                        const current = r.key === key;
                        return (
                          <li key={r.key} className={`group flex items-center hover:bg-slate-50 dark:hover:bg-slate-800/50 ${current ? 'bg-primary/5' : ''}`}>
                            <button
                              type="button"
                              onClick={() => openRecord(r)}
                              className="flex min-w-0 flex-1 items-center gap-2 py-1.5 pl-3 text-left text-[11px]"
                            >
                              <span className={`material-symbols-outlined text-sm ${r.status === 'submitted' ? 'text-emerald-500' : 'text-amber-500'}`}>
                                {r.status === 'submitted' ? 'check_circle' : 'pending'}
                              </span>
                              <span className={`font-bold ${current ? 'text-primary' : 'text-slate-700 dark:text-slate-200'}`}>#{r.personId}</span>
                              <span className="min-w-0 flex-1 truncate text-slate-500">{r.protocolName}</span>
                              <span className="shrink-0 tabular-nums text-slate-400">{fmtTime(r.submittedAt ?? r.updatedAt)}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => session.remove(r.key)}
                              title={r.status === 'submitted' ? 'Delete this annotation' : 'Discard this draft'}
                              aria-label={`Delete annotation for subject ${r.personId}`}
                              className="mx-1.5 p-0.5 rounded text-slate-300 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20"
                            >
                              <span className="material-symbols-outlined text-base">delete</span>
                            </button>
                          </li>
                        );
                      })
                    )}
                  </ul>
                )}
              </div>
              <label className="mt-3 flex flex-col">
                <span className="mb-1 text-[10px] font-bold uppercase tracking-widest text-slate-400">Protocol</span>
                <select className={inputCls} value={protocol?.id ?? ''} onChange={(e) => changeProtocol(e.target.value)}>
                  {protocols.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.version})
                    </option>
                  ))}
                </select>
              </label>
              {protocol?.description && <p className="mt-1.5 text-[11px] text-slate-500">{protocol.description}</p>}
          </div>
            <div className="min-h-0 flex-1 overflow-y-auto custom-scrollbar px-5 py-4 space-y-5">
              {!protocol ? (
                <p className="text-sm text-slate-500">No annotation protocols available.</p>
              ) : (
                fields.map((f) => (
                  <div key={f.id}>
                    <div className="mb-1.5 flex items-center gap-1.5">
                      <span className="text-[10px] font-bold uppercase tracking-widest text-slate-500 dark:text-slate-400">
                        {f.label}
                        {f.required && <span className="ml-0.5 text-red-500">*</span>}
                      </span>
                      {f.hint && f.type !== 'text' && (
                        <span className="material-symbols-outlined cursor-help text-sm text-slate-400" title={f.hint}>info</span>
                      )}
                    </div>
                    <FieldInput field={f} value={answers[f.id]} onChange={(v) => setAnswer(f, v)} />
                  </div>
                ))
              )}
            </div>

        </div>
      </Drawer>
    </>
  );
};

export default AnnotationDrawer;
