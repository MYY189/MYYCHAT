import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { notifApi, type NotifKind, type NotifRow } from '../api/notifications';
import { errMessage } from '../api/client';
import { useRealtime } from '../contexts/RealtimeContext';
import { useToast } from '../contexts/ToastContext';
import { setUnread, useUnreadNotifs } from '../lib/notifStore';
import { Avatar } from './Avatar';
import { Empty, RowSkeleton } from './Feedback';
import { Icon, type IconName } from './Icon';

type Filter = NotifKind | null;
const CHIPS: { key: Filter; label: string }[] = [
  { key: null, label: 'All' },
  { key: 'mention', label: 'Mentions' },
  { key: 'reply', label: 'Replies' },
  { key: 'task', label: 'Tasks due' },
  { key: 'invite', label: 'Invites' },
];
const KIND_ICON: Record<NotifKind, { icon: IconName; word: string }> = {
  mention: { icon: 'user', word: 'Mention' },
  reply: { icon: 'reply', word: 'Reply' },
  task: { icon: 'clock', word: 'Task due' },
  invite: { icon: 'video', word: 'Invite' },
  missed_call: { icon: 'phone', word: 'Missed call' },
};

export function relTime(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 45) return 'now';
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  if (s < 86400 * 7) return `${Math.round(s / 86400)}d`;
  return new Date(iso).toLocaleDateString([], { day: 'numeric', month: 'short' });
}
function dayGroup(iso: string): 'Today' | 'Yesterday' | 'Earlier' {
  const d = new Date(iso);
  const t = new Date();
  if (d.toDateString() === t.toDateString()) return 'Today';
  t.setDate(t.getDate() - 1);
  return d.toDateString() === t.toDateString() ? 'Yesterday' : 'Earlier';
}

/** One row. Swipe left on a touch screen (or use the trash button, shown on hover/focus) to delete. */
function Row({ n, onOpen, onDelete, now }: { n: NotifRow; onOpen: (n: NotifRow) => void; onDelete: (n: NotifRow) => void; now: number }) {
  const [dx, setDx] = useState(0);
  const start = useRef<{ x: number; y: number; lock: boolean } | null>(null);
  const k = KIND_ICON[n.kind] ?? KIND_ICON.mention;
  const unread = !n.read_at;
  return (
    <li className={`nt-item${unread ? ' is-unread' : ''}`} data-id={n.id}>
      <div
        className="nt-row"
        style={dx ? { transform: `translateX(${dx}px)`, transition: 'none' } : undefined}
        onTouchStart={(e) => { start.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, lock: false }; }}
        onTouchMove={(e) => {
          const s = start.current;
          if (!s) return;
          const mx = e.touches[0].clientX - s.x;
          const my = e.touches[0].clientY - s.y;
          if (!s.lock && Math.abs(my) > Math.abs(mx) && Math.abs(my) > 8) { start.current = null; return; }
          if (Math.abs(mx) > 10) s.lock = true;
          if (s.lock) setDx(Math.max(-140, Math.min(0, mx)));
        }}
        onTouchEnd={() => {
          const done = dx <= -90;
          start.current = null;
          setDx(0);
          if (done) onDelete(n);
        }}
      >
        <button type="button" className="nt-main" onClick={() => onOpen(n)} aria-label={`${unread ? 'Unread. ' : ''}${k.word}: ${n.title}${n.body ? `. ${n.body}` : ''}. ${relTime(n.created_at, now)}`}>
          <span className="nt-av" aria-hidden="true">
            {n.actor ? <Avatar name={n.actor.name} src={n.actor.avatar_url} id={n.actor.id} size={40} /> : <span className="nt-av-ph"><Icon name="bell" size={20} /></span>}
            <span className={`nt-kind k-${n.kind}`}><Icon name={k.icon} size={11} /></span>
          </span>
          <span className="nt-text">
            <span className="nt-title">{n.title}</span>
            {n.body && <span className="nt-body">{n.body}</span>}
          </span>
          <span className="nt-when">
            <time dateTime={n.created_at} title={new Date(n.created_at).toLocaleString()}>{relTime(n.created_at, now)}</time>
            {unread && <i className="nt-dot" aria-hidden="true" />}
          </span>
        </button>
        <button type="button" className="nt-del" aria-label={`Delete notification: ${n.title}`} title="Delete" onClick={() => onDelete(n)}>
          <Icon name="trash" size={16} />
        </button>
      </div>
      <span className="nt-swipe-bg" aria-hidden="true"><Icon name="trash" size={18} /></span>
    </li>
  );
}

export function NotificationsPage() {
  const nav = useNavigate();
  const rt = useRealtime();
  const toast = useToast();
  const total = useUnreadNotifs();
  const [filter, setFilter] = useState<Filter>(null);
  const [rows, setRows] = useState<NotifRow[] | null>(null);
  const [next, setNext] = useState<number | null>(null);
  const [byKind, setByKind] = useState<Partial<Record<NotifKind, number>>>({});
  const [error, setError] = useState('');
  const [more, setMore] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [perm, setPerm] = useState<NotificationPermission | 'none'>(typeof Notification === 'undefined' ? 'none' : Notification.permission);
  const filterRef = useRef<Filter>(null);
  filterRef.current = filter;

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  const load = useCallback(async (f: Filter) => {
    setRows(null);
    setError('');
    try {
      const r = await notifApi.list(f);
      if (filterRef.current !== f) return;
      setRows(r.results);
      setNext(r.next_before);
      setByKind(r.unread_by_kind ?? {});
      setUnread(r.unread_count);
    } catch (e) {
      if (filterRef.current === f) { setRows([]); setError(errMessage(e)); }
    }
  }, []);
  useEffect(() => { void load(filter); }, [filter, load]);

  // Live: a new notification lands at the top (when it matches the filter) and the counts move.
  useEffect(
    () =>
      rt.subscribe((f) => {
        if ((f as { type: string }).type !== 'notification.new') return;
        const { notification: n } = f as unknown as { notification: NotifRow };
        setByKind((b) => ({ ...b, [n.kind]: (b[n.kind] ?? 0) + 1 }));
        if (filterRef.current && filterRef.current !== n.kind) return;
        setRows((r) => (r && !r.some((x) => x.id === n.id) ? [n, ...r] : r));
      }),
    [rt],
  );

  const bump = (n: NotifRow) => setByKind((b) => ({ ...b, [n.kind]: Math.max(0, (b[n.kind] ?? 0) - 1) }));

  const open = (n: NotifRow) => {
    if (!n.read_at) {
      setRows((r) => r && r.map((x) => (x.id === n.id ? { ...x, read_at: new Date().toISOString() } : x)));
      bump(n);
      setUnread(total - 1);
      notifApi.read(n.id).then((r) => setUnread(r.unread)).catch(() => undefined);
    }
    if (n.link.startsWith('/')) nav(n.link);
  };
  const remove = (n: NotifRow) => {
    const keep = rows;
    setRows((r) => r && r.filter((x) => x.id !== n.id));
    if (!n.read_at) { bump(n); setUnread(total - 1); }
    notifApi.remove(n.id).then((r) => setUnread(r.unread)).catch((e) => { setRows(keep); toast.error(errMessage(e)); void load(filterRef.current); });
  };
  const readAll = async () => {
    try {
      const r = await notifApi.readAll();
      setRows((x) => x && x.map((y) => (y.read_at ? y : { ...y, read_at: new Date().toISOString() })));
      setByKind({});
      setUnread(r.unread);
    } catch (e) { toast.error(errMessage(e)); }
  };
  const loadMore = async () => {
    if (!next || more) return;
    setMore(true);
    try {
      const r = await notifApi.list(filter, next);
      setRows((x) => [...(x ?? []), ...r.results.filter((y) => !(x ?? []).some((z) => z.id === y.id))]);
      setNext(r.next_before);
    } catch (e) { toast.error(errMessage(e)); }
    setMore(false);
  };

  const groups = useMemo(() => {
    const g: { name: string; items: NotifRow[] }[] = [];
    for (const n of rows ?? []) {
      const name = dayGroup(n.created_at);
      const last = g[g.length - 1];
      if (last && last.name === name) last.items.push(n); else g.push({ name, items: [n] });
    }
    return g;
  }, [rows]);

  const countFor = (k: Filter) => (k === null ? total : byKind[k] ?? 0);

  return (
    <section className="nt-page" aria-labelledby="nt-h">
      {(perm === 'default' || perm === 'denied') && (
        <div className={`notice-card notice-${perm === 'denied' ? 'warning' : 'info'}`} role="note" style={{ margin: '12px 16px 0' }}>
          <span className="notice-ico"><Icon name="bell" size={20} /></span>
          <div>
            <strong>{perm === 'denied' ? 'Desktop alerts are blocked' : 'Turn on desktop alerts'}</strong>
            <p>{perm === 'denied' ? 'Allow notifications for this site in your browser settings (the lock icon next to the address) to get alerts when MYYCHAT is in the background.' : 'Get a pop-up for new messages, mentions and missed calls while MYYCHAT is open in another tab.'}</p>
            {perm === 'default' && <div className="notice-actions"><button className="btn btn-primary btn-sm" onClick={() => void Notification.requestPermission().then(setPerm)}>Turn on</button></div>}
          </div>
        </div>
      )}
      <header className="nt-head">
        <div className="nt-head-t">
          <h2 id="nt-h">Notifications</h2>
          <p className="nt-sub" aria-live="polite">{total ? `${total} unread` : 'You are all caught up'}</p>
        </div>
        <button type="button" className="btn ghost nt-readall" onClick={() => void readAll()} disabled={!total}>
          <Icon name="check" size={16} /> <span>Mark all read</span>
        </button>
      </header>
      <div className="nt-chips" role="group" aria-label="Filter notifications">
        {CHIPS.map((c) => {
          const n = countFor(c.key);
          return (
            <button key={c.label} type="button" className={`nt-chip${filter === c.key ? ' on' : ''}`} aria-pressed={filter === c.key} onClick={() => setFilter(c.key)}>
              {c.label}{n > 0 && <b aria-label={`${n} unread`}>{n > 99 ? '99+' : n}</b>}
            </button>
          );
        })}
      </div>
      <div className="nt-scroll">
        {rows === null ? (
          <RowSkeleton rows={6} label="Loading notifications" />
        ) : error ? (
          <Empty title="Could not load notifications" icon="bell" action={<button type="button" className="btn" onClick={() => void load(filter)}>Try again</button>}>{error}</Empty>
        ) : rows.length === 0 ? (
          <div className="nt-empty">
            <Empty title={filter ? 'Nothing here' : 'No notifications yet'} icon="bell">
              {filter ? 'Nothing in this filter. Pick All to see everything.' : 'Mentions, replies, reminders that are due and meeting invites will show up here. Messages in end-to-end encrypted chats are never read by the server, so they do not appear.'}
            </Empty>
          </div>
        ) : (
          <>
            {groups.map((g) => (
              <div key={g.name} className="nt-group" role="group" aria-label={g.name}>
                <h3 className="nt-gh">{g.name}</h3>
                <ul className="nt-list">
                  {g.items.map((n) => <Row key={n.id} n={n} now={now} onOpen={open} onDelete={remove} />)}
                </ul>
              </div>
            ))}
            {next && <button type="button" className="btn ghost nt-more" onClick={() => void loadMore()} disabled={more}>{more ? 'Loading' : 'Load older'}</button>}
          </>
        )}
      </div>
    </section>
  );
}
