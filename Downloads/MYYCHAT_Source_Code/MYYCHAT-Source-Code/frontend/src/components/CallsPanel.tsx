import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { callsApi, type CallRow } from '../api/calls';
import { errMessage } from '../api/client';
import { useRealtime } from '../contexts/RealtimeContext';
import { useCall } from '../contexts/CallContext';
import { useToast } from '../contexts/ToastContext';
import { setMissedCount } from '../lib/callsStore';
import { fmtDateTime, fmtDay, fmtTime } from '../lib/util';
import { Avatar } from './Avatar';
import { ConfirmDialog } from './ConfirmDialog';
import { Dialog } from './Dialog';
import { Empty, RowSkeleton } from './Feedback';
import { Icon } from './Icon';

type Tab = 'all' | 'missed';

export function fmtDuration(s: number | null): string {
  if (s == null || s <= 0) return '';
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`;
}

function relTime(iso: string, now: number): string {
  const diff = Math.max(0, now - new Date(iso).getTime());
  if (diff < 60_000) return 'Just now';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} min ago`;
  const day = fmtDay(iso);
  return day === 'Today' ? fmtTime(iso) : day;
}

export function statusLabel(r: CallRow): string {
  const out = r.direction === 'outgoing';
  switch (r.status) {
    case 'missed': return out ? 'No answer' : 'Missed';
    case 'cancelled': return out ? 'Cancelled' : 'Missed';
    case 'declined': return 'Declined';
    case 'busy': return 'Busy';
    case 'failed': return 'Failed';
    case 'ringing': return out ? 'Calling…' : 'Ringing…';
    default: return 'Answered';
  }
}

function CallActions({ row, onClose, onRemove }: { row: CallRow; onClose: () => void; onRemove: (r: CallRow) => void }) {
  const call = useCall();
  const rt = useRealtime();
  const toast = useToast();
  const nav = useNavigate();
  const busy = call.call.phase !== 'idle';
  const dur = fmtDuration(row.duration_seconds);
  const go = (video: boolean) => {
    onClose();
    void call.start(row.peer.id, row.peer.name, video);
  };
  const message = async () => {
    try {
      const conv = rt.directWith(row.peer.id) ?? (await rt.openDirect(row.peer.id));
      onClose();
      nav(`/chats/${conv.id}`);
    } catch (e) {
      toast.error(e);
    }
  };
  return (
    <Dialog title={row.peer.name} onClose={onClose}>
      <div className="call-detail">
        <Avatar name={row.peer.name} src={row.peer.avatar_url} id={row.peer.id} size={64} />
        <p className={`call-detail-status ${row.missed ? 'is-missed' : ''}`}>
          {row.direction === 'incoming' ? 'Incoming' : 'Outgoing'} {row.kind === 'video' ? 'video' : 'voice'} call · {statusLabel(row)}
        </p>
        <p className="muted small">{fmtDateTime(row.started_at)}{dur ? ` · ${dur}` : ''}</p>
        <div className="call-detail-actions">
          <button className="btn btn-primary" disabled={busy} onClick={() => go(false)}><Icon name="phone" size={16} /> Call back</button>
          <button className="btn" disabled={busy} onClick={() => go(true)}><Icon name="video" size={16} /> Video call back</button>
          <button className="btn" onClick={() => void message()}><Icon name="chat" size={16} /> Message</button>
          <button className="btn call-remove" onClick={() => onRemove(row)}><Icon name="trash" size={16} /> Remove from history</button>
        </div>
      </div>
    </Dialog>
  );
}

function Row({ row, now, onOpen }: { row: CallRow; now: number; onOpen: (r: CallRow) => void }) {
  const [exact, setExact] = useState(false);
  const timer = useRef<number | null>(null);
  const long = useRef(false);
  const dur = fmtDuration(row.duration_seconds);
  const label = statusLabel(row);
  const rel = relTime(row.started_at, now);
  const full = fmtDateTime(row.started_at);
  const press = () => {
    long.current = false;
    timer.current = window.setTimeout(() => { long.current = true; setExact(true); }, 500);
  };
  const release = () => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = null;
  };
  return (
    <li>
      <button
        type="button"
        className={`call-row ${row.missed ? 'is-missed' : ''}`}
        aria-label={`${label} ${row.direction} ${row.kind === 'video' ? 'video' : 'voice'} call ${row.direction === 'incoming' ? 'from' : 'to'} ${row.peer.name}, ${full}`}
        title={full}
        onPointerDown={press}
        onPointerUp={release}
        onPointerLeave={release}
        onPointerCancel={release}
        onContextMenu={(e) => { if (long.current) e.preventDefault(); }}
        onClick={() => {
          if (long.current) { long.current = false; return; }
          setExact(false);
          onOpen(row);
        }}
      >
        <Avatar name={row.peer.name} src={row.peer.avatar_url} id={row.peer.id} size={44} />
        <span className="call-main">
          <strong className="call-name">{row.peer.name}</strong>
          <span className="call-sub">
            <Icon name={row.direction === 'incoming' ? 'callIn' : 'callOut'} size={14} className="call-arrow" />
            <Icon name={row.kind === 'video' ? 'video' : 'phone'} size={14} />
            <span>{label}</span>
          </span>
        </span>
        <span className="call-when">
          <span className="call-time">{exact ? full : rel}</span>
          {dur && <span className="call-dur">{dur}</span>}
        </span>
      </button>
    </li>
  );
}

export function CallsPanel() {
  const rt = useRealtime();
  const toast = useToast();
  const [tab, setTab] = useState<Tab>('all');
  const [rows, setRows] = useState<CallRow[] | null>(null);
  const [next, setNext] = useState<number | null>(null);
  const [more, setMore] = useState(false);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<CallRow | null>(null);
  const [clear, setClear] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const tabRef = useRef(tab);
  tabRef.current = tab;

  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(t);
  }, []);

  const markSeen = useCallback(() => {
    setMissedCount(0);
    callsApi.seen().catch(() => undefined);
  }, []);

  useEffect(() => {
    markSeen();
  }, [markSeen]);

  const load = useCallback(async (t: Tab) => {
    setRows(null);
    setFailed(false);
    try {
      const p = await callsApi.list(t === 'missed');
      if (tabRef.current !== t) return;
      setRows(p.results);
      setNext(p.next_before);
    } catch (e) {
      setFailed(true);
      setRows([]);
      toast.error(errMessage(e));
    }
  }, [toast]);

  useEffect(() => {
    void load(tab);
  }, [tab, load]);

  useEffect(
    () =>
      rt.subscribe((f) => {
        if ((f as { type: string }).type !== 'call.log') return;
        const row = (f as unknown as { call: CallRow }).call;
        if (row.missed && row.direction === 'incoming') markSeen();
        setRows((cur) => {
          if (cur == null) return cur;
          const i = cur.findIndex((r) => r.id === row.id);
          if (i >= 0) return cur.map((r) => (r.id === row.id ? row : r));
          if (tabRef.current === 'missed' && !row.missed) return cur;
          return [row, ...cur].sort((a, b) => b.id - a.id);
        });
      }),
    [rt, markSeen],
  );

  const loadMore = async () => {
    if (!next) return;
    setMore(true);
    try {
      const p = await callsApi.list(tab === 'missed', next);
      setRows((cur) => [...(cur ?? []), ...p.results.filter((r) => !(cur ?? []).some((c) => c.id === r.id))]);
      setNext(p.next_before);
    } catch (e) {
      toast.error(errMessage(e));
    } finally {
      setMore(false);
    }
  };

  const remove = async (r: CallRow) => {
    setOpen(null);
    try {
      await callsApi.remove(r.id);
      setRows((cur) => (cur ?? []).filter((x) => x.id !== r.id));
      toast.success('Removed from your call history');
    } catch (e) {
      toast.error(errMessage(e));
    }
  };

  return (
    <div className="panel calls-panel">
      <header className="panel-head">
        <h1>Calls</h1>
        <div className="grow" />
        <button className="btn" disabled={!rows?.length} onClick={() => setClear(true)}>Clear history</button>
      </header>
      <div className="calls-tabs tabs" role="tablist" aria-label="Call filter">
        {(['all', 'missed'] as Tab[]).map((t) => (
          <button key={t} role="tab" id={`calls-tab-${t}`} aria-selected={tab === t} aria-controls="calls-list" className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>
            {t === 'all' ? 'All' : 'Missed'}
          </button>
        ))}
      </div>
      <div className="scroll" id="calls-list" role="tabpanel" aria-labelledby={`calls-tab-${tab}`}>
        {rows === null && <RowSkeleton rows={6} label="Loading calls" />}
        {rows && rows.length === 0 && failed && (
          <Empty icon="refresh" title="Could not load calls" action={<button className="btn" onClick={() => void load(tab)}>Try again</button>} />
        )}
        {rows && rows.length === 0 && !failed && (
          <Empty icon={tab === 'missed' ? 'callIn' : 'phone'} title={tab === 'missed' ? 'No missed calls' : 'No calls yet'}>
            {tab === 'missed' ? 'Calls you did not answer will show up here.' : 'Voice and video calls you make or receive are listed here. Start one from any chat.'}
          </Empty>
        )}
        {!!rows?.length && (
          <ul className="rows plain call-list">
            {rows.map((r) => <Row key={r.id} row={r} now={now} onOpen={setOpen} />)}
          </ul>
        )}
        {next && rows && <button className="btn call-more" disabled={more} onClick={() => void loadMore()}>{more ? 'Loading…' : 'Load more'}</button>}
      </div>
      {open && <CallActions row={open} onClose={() => setOpen(null)} onRemove={(r) => void remove(r)} />}
      {clear && (
        <ConfirmDialog
          title="Clear call history?"
          body="This removes all calls from your list only. The other people keep their own history."
          confirmLabel="Clear history"
          danger
          onClose={() => setClear(false)}
          onConfirm={async () => {
            try {
              await callsApi.clear();
              setRows([]);
              setNext(null);
              setMissedCount(0);
            } catch (e) {
              toast.error(errMessage(e));
            }
          }}
        />
      )}
    </div>
  );
}
