import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { proApi, type NotificationRow, type ProPost } from '../../api/spacesPro';
import { useAuth } from '../../contexts/AuthContext';
import { useRealtime } from '../../contexts/RealtimeContext';
import { useToast } from '../../contexts/ToastContext';
import { fmtDateTime } from '../../lib/util';
import { Dialog } from '../Dialog';
import { SIcon } from './bits';

/** Bell with an unread count in the Communities header. Fed by REST and by live 'notification' frames. */
export function NotificationBell() {
  const { user } = useAuth();
  const rt = useRealtime();
  const nav = useNavigate();
  const toast = useToast();
  const [unread, setUnread] = useState(0);
  const [items, setItems] = useState<NotificationRow[]>([]);
  const [open, setOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await proApi.notifications();
      setUnread(r.unread);
      setItems(r.items);
    } catch { /* keep what we have */ }
  }, []);
  useEffect(() => { if (user) void load(); }, [user, load]);
  useEffect(() => rt.subscribe((f) => {
    if (f.type !== 'notification') return;
    setUnread((n) => n + 1);
    void load();
  }), [rt, load]);

  const markAll = async () => {
    try {
      await proApi.markAllRead();
      setUnread(0);
      setItems((l) => l.map((x) => ({ ...x, read: true })));
    } catch (e) {
      toast.error(e);
    }
  };
  return (
    <>
      <button className="icon-btn" aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'} title="Notifications" onClick={() => { setOpen(true); void load(); }}>
        <SIcon name="bell" />{unread > 0 && <b className="badge">{unread > 99 ? '99+' : unread}</b>}
      </button>
      {open && (
        <Dialog title="Notifications" onClose={() => setOpen(false)} footer={<button className="btn" disabled={unread === 0} onClick={() => void markAll()}>Mark all read</button>}>
          {items.length === 0 ? <p className="hint">Nothing yet. You will see staff alerts, mentions and new posts here.</p> : (
            <ul className="plain-list sx-notifs">
              {items.map((n) => (
                <li key={n.id}>
                  <button type="button" className={`sx-notif${n.read ? '' : ' unread'}`} disabled={n.space_id === null} onClick={() => { setOpen(false); if (n.space_id !== null) nav(`/spaces/${n.space_id}${n.post_id ? `?post=${n.post_id}` : ''}`); }}>
                    <span>{n.text}</span><small className="muted">{n.space ? `${n.space} · ` : ''}{fmtDateTime(n.created_at)}</small>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Dialog>
      )}
    </>
  );
}

/** Posts I bookmarked, across all spaces. */
export function SavedPostsButton() {
  const nav = useNavigate();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<ProPost[] | null>(null);
  return (
    <>
      <button className="icon-btn" aria-label="Saved posts" title="Saved posts" onClick={() => { setOpen(true); setRows(null); void proApi.saved().then(setRows).catch((e) => toast.error(e)); }}><SIcon name="bookmark" /></button>
      {open && (
        <Dialog title="Saved posts" onClose={() => setOpen(false)}>
          {!rows ? <p className="hint">Loading…</p> : rows.length === 0 ? <p className="hint">Nothing saved yet. Use the bookmark on a post.</p> : (
            <ul className="plain-list sx-notifs">
              {rows.map((p) => (
                <li key={`${p.space_id}-${p.id}`}>
                  <button type="button" className="sx-notif" onClick={() => { setOpen(false); nav(`/spaces/${p.space_id}?post=${p.id}`); }}>
                    <span className="sx-clamp">{p.text || (p.event ? p.event.title : 'Photo or file')}</span><small className="muted">{p.space_name} · {fmtDateTime(p.created_at)}</small>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Dialog>
      )}
    </>
  );
}
