import { useEffect, useRef, useSyncExternalStore } from 'react';
import { useNavigate } from 'react-router-dom';
import { notifApi, type NotifRow } from '../api/notifications';
import { useRealtime } from '../contexts/RealtimeContext';
import { useToast } from '../contexts/ToastContext';

/** Tiny shared store so the nav badge and the Notifications page always agree on the unread count. */
let count = 0;
const subs = new Set<() => void>();
export function setUnread(n: number) {
  const v = Math.max(0, n | 0);
  if (v === count) return;
  count = v;
  subs.forEach((f) => f());
}
const sub = (f: () => void) => {
  subs.add(f);
  return () => void subs.delete(f);
};
export const useUnreadNotifs = () => useSyncExternalStore(sub, () => count, () => 0);

function desktopAlert(n: NotifRow) {
  try {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted' || !document.hidden) return;
    new Notification(n.title, { body: n.body, tag: `n-${n.id}` });
  } catch { /* not supported here */ }
}

/** Mount once (in the nav): loads the badge, keeps it live over the websocket (`notification.new`),
 *  and, when there is no socket, asks the server every 20 s so alerts still arrive. */
export function useNotifBadge() {
  const rt = useRealtime();
  const toast = useToast();
  const nav = useNavigate();
  const lastSeen = useRef<number | null>(null); // null until the first load, so the first poll cannot swallow a new item
  const show = (n: NotifRow) => {
    desktopAlert(n);
    // Missed calls already toast with a "Call back" button; the Notifications page shows the rest itself.
    if (n.kind !== 'missed_call' && !location.pathname.startsWith('/notifications')) {
      toast.info(n.title, n.link ? { label: 'View', run: () => nav('/notifications') } : undefined);
    }
  };
  useEffect(() => {
    let alive = true;
    notifApi.list(null).then((r) => { if (!alive) return; setUnread(r.unread_count); lastSeen.current = r.results[0]?.id ?? 0; }).catch(() => undefined);
    return () => { alive = false; };
  }, []);
  useEffect(
    () =>
      rt.subscribe((f) => {
        if ((f as { type: string }).type !== 'notification.new') return;
        const { notification: n, unread } = f as unknown as { notification: NotifRow; unread: number };
        setUnread(unread);
        lastSeen.current = Math.max(lastSeen.current ?? 0, n.id);
        show(n);
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rt, toast, nav],
  );
  const statusRef = useRef(rt.socketStatus);
  statusRef.current = rt.socketStatus;
  useEffect(() => {
    let busy = false;
    const tick = async () => {
      if (busy || !navigator.onLine || statusRef.current === 'open') return;
      busy = true;
      try {
        const r = await notifApi.list(null);
        setUnread(r.unread_count);
        if (lastSeen.current === null) { lastSeen.current = r.results[0]?.id ?? 0; return; }
        const since = lastSeen.current;
        const fresh = r.results.filter((n) => n.id > since && !n.read_at).reverse();
        for (const n of fresh.slice(-3)) show(n);
        if (r.results[0]) lastSeen.current = Math.max(since, r.results[0].id);
      } catch { /* next round */ } finally { busy = false; }
    };
    const t = window.setInterval(() => void tick(), 20000);
    const onVis = () => { if (!document.hidden) void tick(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { window.clearInterval(t); document.removeEventListener('visibilitychange', onVis); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
