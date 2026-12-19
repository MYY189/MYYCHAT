import { useEffect, useSyncExternalStore } from 'react';
import { callsApi, type CallRow } from '../api/calls';
import { useRealtime } from '../contexts/RealtimeContext';
import { useToast } from '../contexts/ToastContext';
import { useCall } from '../contexts/CallContext';

/** Tiny shared store so the nav badge and the Calls page always agree on the missed-call count. */
let count = 0;
const subs = new Set<() => void>();
export function setMissedCount(n: number) {
  const v = Math.max(0, n | 0);
  if (v === count) return;
  count = v;
  subs.forEach((f) => f());
}
const sub = (f: () => void) => {
  subs.add(f);
  return () => void subs.delete(f);
};
export const useMissedCount = () => useSyncExternalStore(sub, () => count, () => 0);

const toasted = new Set<number>();

/** Mount once (in the nav). Loads the badge, keeps it live over the websocket and toasts new missed calls. */
export function useCallBadge() {
  const rt = useRealtime();
  const toast = useToast();
  const call = useCall();
  useEffect(() => {
    let alive = true;
    callsApi.missedCount().then((r) => alive && setMissedCount(r.count)).catch(() => undefined);
    return () => { alive = false; };
  }, []);
  useEffect(
    () =>
      rt.subscribe((f) => {
        if ((f as { type: string }).type !== 'call.log') return;
        const { call: row, missed_count } = f as unknown as { call: CallRow; missed_count: number };
        const onPage = location.pathname.startsWith('/calls');
        if (row.missed && row.direction === 'incoming' && !toasted.has(row.id)) {
          toasted.add(row.id);
          if (!onPage) {
            const video = row.kind === 'video';
            toast.info(`Missed ${video ? 'video ' : ''}call from ${row.peer.name}`, { label: 'Call back', run: () => void call.start(row.peer.id, row.peer.name, video) });
          }
        }
        setMissedCount(onPage ? 0 : missed_count);
      }),
    [rt, toast, call],
  );
}
