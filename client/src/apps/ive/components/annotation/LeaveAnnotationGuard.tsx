import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import type { AnnotationSession } from './useAnnotationSession';

/**
 * Asks before leaving a cohort with unsaved annotation work.
 *
 * The app uses <BrowserRouter>, where react-router's useBlocker is not
 * available, so leaving is caught at the three places it can be:
 *  - in-app links: a capture-phase click listener on the document, which runs
 *    before React's own handlers, holds the navigation for the dialog;
 *  - buttons that navigate in code: call `guardedNavigate` instead;
 *  - reload / closing the tab: the browser's own beforeunload prompt.
 * Browser back/forward can't be held; the session saves to this browser on
 * unmount instead (see useAnnotationSession).
 */
export function useLeaveGuard(dirty: boolean, isInside: (path: string) => boolean) {
  const navigate = useNavigate();
  const [pendingTo, setPendingTo] = useState<string | null>(null);
  const state = useRef({ dirty, isInside });
  state.current = { dirty, isInside };

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (!state.current.dirty || e.defaultPrevented || e.button !== 0) return;
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!a || (a.target && a.target !== '_self') || a.hasAttribute('download')) return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin || state.current.isInside(url.pathname)) return;
      e.preventDefault();
      e.stopPropagation();
      setPendingTo(url.pathname + url.search + url.hash);
    };
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!state.current.dirty) return;
      e.preventDefault();
      e.returnValue = '';
    };
    document.addEventListener('click', onClick, true);
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      document.removeEventListener('click', onClick, true);
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, []);

  const guardedNavigate = useCallback(
    (to: string) => (state.current.dirty && !state.current.isInside(to) ? setPendingTo(to) : navigate(to)),
    [navigate]
  );

  const proceed = useCallback(() => {
    const to = pendingTo;
    setPendingTo(null);
    if (to) navigate(to);
  }, [navigate, pendingTo]);

  return { pendingTo, guardedNavigate, proceed, cancel: () => setPendingTo(null) };
}

interface DialogProps {
  session: AnnotationSession;
  onProceed: () => void;
  onCancel: () => void;
}

export const LeaveAnnotationDialog: React.FC<DialogProps> = ({ session, onProceed, onCancel }) => {
  const [saveFailed, setSaveFailed] = useState(false);
  const count = session.list.length;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onCancel();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  const btn = 'flex w-full items-center gap-3 rounded-xl border px-4 py-3 text-left transition-colors';

  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/40 p-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-2xl">
        <h2 className="text-base font-bold text-slate-900 dark:text-white">Keep your annotation work?</h2>
        <p className="mt-1 text-sm text-slate-500">
          You have unsaved annotation work in this cohort ({session.collected.length} submitted, {session.drafts.length} in
          progress). What should happen to it?
        </p>

        <div className="mt-5 space-y-2">
          <button
            className={`${btn} border-primary bg-primary/5 hover:bg-primary/10`}
            onClick={() => (session.save() ? onProceed() : setSaveFailed(true))}
          >
            <span className="material-symbols-outlined text-primary">save</span>
            <span className="flex flex-col">
              <span className="text-sm font-bold text-slate-900 dark:text-white">Save in this browser</span>
              <span className="mt-0.5 text-xs text-slate-500">Reopen this cohort to continue where you left off.</span>
            </span>
          </button>
          <button
            className={`${btn} border-slate-200 dark:border-slate-700 hover:border-primary/50`}
            onClick={() => {
              session.exportFile();
              session.save();
              onProceed();
            }}
          >
            <span className="material-symbols-outlined text-slate-500">download</span>
            <span className="flex flex-col">
              <span className="text-sm font-bold text-slate-900 dark:text-white">Export JSON and leave</span>
              <span className="mt-0.5 text-xs text-slate-500">Download {count} annotation{count === 1 ? '' : 's'}; upload the file later to continue.</span>
            </span>
          </button>
          <button
            className={`${btn} border-slate-200 dark:border-slate-700 hover:border-red-300`}
            onClick={() => {
              session.discardChanges();
              onProceed();
            }}
          >
            <span className="material-symbols-outlined text-red-500">delete</span>
            <span className="flex flex-col">
              <span className="text-sm font-bold text-red-600">Leave without saving</span>
              <span className="mt-0.5 text-xs text-slate-500">Changes since your last save or export are lost.</span>
            </span>
          </button>
        </div>

        {saveFailed && <p className="mt-3 text-xs text-red-500">Could not save in this browser (storage blocked or full). Export instead.</p>}

        <div className="mt-5 flex justify-end">
          <button onClick={onCancel} className="rounded-lg px-4 py-2 text-xs font-bold text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800">
            Stay on this cohort
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
