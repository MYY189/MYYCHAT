import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ApiError } from '../api/client';

export type NoticeKind = 'error' | 'warning' | 'info' | 'success';
interface Action { label: string; run: () => void }
interface Toast { id: number; kind: NoticeKind; title: string; text: string; action?: Action; ms: number }
interface ToastApi {
  error: (e: unknown, action?: Action) => void;
  warning: (t: string, action?: Action) => void;
  info: (t: string, action?: Action) => void;
  success: (t: string) => void;
}
const Ctx = createContext<ToastApi | null>(null);

/** Turn any thrown value into a friendly card title + message. */
export function describeError(e: unknown): { title: string; text: string } {
  if (e instanceof ApiError) {
    if (e.status === 429) return { title: 'Slow down a little', text: e.retryAfter ? `Too many attempts. Try again in ${e.retryAfter} seconds.` : e.message || 'Too many attempts. Try again shortly.' };
    if (e.status === 401) return { title: 'Session expired', text: 'Please sign in again to continue.' };
    if (e.status === 403) return { title: 'Not allowed', text: e.message || 'You do not have permission to do that.' };
    if (e.status === 404) return { title: 'Not found', text: e.message || 'That item no longer exists.' };
    if (e.status >= 500) return { title: 'Server problem', text: 'Something went wrong on our side. Please try again in a moment.' };
    return { title: 'Could not complete that', text: e.message || 'Please check the details and try again.' };
  }
  const msg = e instanceof Error ? e.message : typeof e === 'string' ? e : '';
  if (/failed to fetch|networkerror|load failed|network request failed/i.test(msg)) return { title: 'No connection', text: 'Check your internet connection and try again.' };
  return { title: 'Something went wrong', text: msg || 'Please try again.' };
}

const TITLES: Record<NoticeKind, string> = { error: 'Error', warning: 'Warning', info: 'Note', success: 'Done' };

export function NoticeIcon({ kind }: { kind: NoticeKind }) {
  const p = { width: 20, height: 20, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true };
  if (kind === 'success') return <svg {...p}><circle cx="12" cy="12" r="9" /><path d="m8 12.5 2.8 2.8L16 9.5" /></svg>;
  if (kind === 'warning') return <svg {...p}><path d="M10.3 3.9 2.4 17.6A2 2 0 0 0 4.1 20.6h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" /><path d="M12 9.5v4M12 17h.01" /></svg>;
  if (kind === 'info') return <svg {...p}><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" /></svg>;
  return <svg {...p}><circle cx="12" cy="12" r="9" /><path d="m9 9 6 6M15 9l-6 6" /></svg>;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const n = useRef(0);
  const close = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const push = useCallback((kind: NoticeKind, text: string, title?: string, action?: Action, ms?: number) => {
    const id = ++n.current;
    const dur = ms ?? (kind === 'error' ? 8000 : kind === 'warning' ? 7000 : action ? 9000 : 4500);
    setToasts((t) => [...t.filter((x) => !(x.kind === kind && x.text === text)).slice(-3), { id, kind, title: title || TITLES[kind], text, action, ms: dur }]);
    if (dur > 0) window.setTimeout(() => close(id), dur);
    return id;
  }, [close]);
  const api = useMemo<ToastApi>(
    () => ({
      error: (e, a) => { const d = describeError(e); push('error', d.text, d.title, a); },
      warning: (t, a) => push('warning', t, undefined, a),
      info: (t, a) => push('info', t, undefined, a),
      success: (t) => push('success', t),
    }),
    [push],
  );

  // Connection problems and anything nobody caught become cards too.
  useEffect(() => {
    let offlineId = 0;
    const off = () => { offlineId = push('warning', 'You are offline. Messages will send when the connection is back.', 'No connection', undefined, 0); };
    const on = () => { if (offlineId) close(offlineId); offlineId = 0; push('success', 'Back online.'); };
    const rej = (ev: PromiseRejectionEvent) => {
      const r = ev.reason;
      if (r instanceof ApiError && r.status === 401) return; // handled by the sign-in flow
      if (r instanceof ApiError || (r instanceof TypeError && /fetch/i.test(r.message))) { const d = describeError(r); push('error', d.text, d.title); }
    };
    if (typeof navigator !== 'undefined' && navigator.onLine === false) off();
    window.addEventListener('offline', off);
    window.addEventListener('online', on);
    window.addEventListener('unhandledrejection', rej);
    return () => { window.removeEventListener('offline', off); window.removeEventListener('online', on); window.removeEventListener('unhandledrejection', rej); };
  }, [push, close]);

  return (
    <Ctx.Provider value={api}>
      {children}
      <div className="toasts" role="region" aria-label="Notices">
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast-${t.kind}`} role={t.kind === 'error' || t.kind === 'warning' ? 'alert' : 'status'} aria-live={t.kind === 'error' ? 'assertive' : 'polite'}>
            <span className="toast-ico"><NoticeIcon kind={t.kind} /></span>
            <div className="toast-body">
              <strong className="toast-title">{t.title}</strong>
              <span className="toast-text">{t.text}</span>
              {t.action && <button className="toast-action" onClick={() => { t.action?.run(); close(t.id); }}>{t.action.label}</button>}
            </div>
            <button className="icon-btn sm toast-x" aria-label="Dismiss" onClick={() => close(t.id)}>×</button>
            {t.ms > 0 && <i className="toast-bar" style={{ animationDuration: `${t.ms}ms` }} />}
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}
export function useToast(): ToastApi {
  const c = useContext(Ctx);
  if (!c) throw new Error('ToastProvider missing');
  return c;
}
