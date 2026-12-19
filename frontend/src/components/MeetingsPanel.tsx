import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { meetApi } from '../api/endpoints';
import { errMessage } from '../api/client';
import type { Meeting, MeetingSettings } from '../api/types';
import { useToast } from '../contexts/ToastContext';
import { fmtDateTime } from '../lib/util';
import { Icon } from './Icon';
import { Dialog } from './Dialog';
import { Empty, RowSkeleton } from './Feedback';

const linkOf = (m: Meeting) => `${location.origin}${m.link || `/meet/${m.code}`}`;

function CreateMeeting({ onClose, onCreated }: { onClose: () => void; onCreated: (m: Meeting) => void }) {
  const [title, setTitle] = useState('');
  const [when, setWhen] = useState('');
  const [waiting, setWaiting] = useState(false);
  const [share, setShare] = useState<MeetingSettings['allow_screen_share']>('all');
  const [board, setBoard] = useState<MeetingSettings['allow_whiteboard_edit']>('all');
  const [pct, setPct] = useState(75);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const m = await meetApi.create({
        title: title.trim(),
        scheduled_at: when ? new Date(when).toISOString() : null,
        settings: { waiting_room: waiting, allow_screen_share: share, allow_whiteboard_edit: board, attendance_threshold_pct: pct },
      });
      onCreated(m);
    } catch (x) {
      setErr(errMessage(x));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog title="New meeting" onClose={onClose}>
      <form onSubmit={(e) => void submit(e)} className="stack">
        <label className="field"><span>Title</span><input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} required placeholder="Weekly sync" /></label>
        <label className="field"><span>Schedule (optional)</span><input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} /></label>
        <label className="check"><input type="checkbox" checked={waiting} onChange={(e) => setWaiting(e.target.checked)} /> Waiting room: admit people one by one</label>
        <div className="grid2">
          <label className="field"><span>Who can share screen</span>
            <select value={share} onChange={(e) => setShare(e.target.value as MeetingSettings['allow_screen_share'])}><option value="all">Everyone</option><option value="host">Host and co-hosts</option></select>
          </label>
          <label className="field"><span>Who can edit whiteboard</span>
            <select value={board} onChange={(e) => setBoard(e.target.value as MeetingSettings['allow_whiteboard_edit'])}><option value="all">Everyone</option><option value="host">Host and co-hosts</option></select>
          </label>
        </div>
        <label className="field"><span>Attendance threshold: present at {pct}% or more of the meeting</span>
          <input type="range" min={10} max={100} step={5} value={pct} onChange={(e) => setPct(Number(e.target.value))} />
        </label>
        {err && <p className="field-error" role="alert">{err}</p>}
        <button className="btn btn-primary" disabled={busy || !title.trim()}>{busy ? 'Creating…' : 'Create meeting'}</button>
      </form>
    </Dialog>
  );
}

export function MeetingsPanel() {
  const toast = useToast();
  const nav = useNavigate();
  const [list, setList] = useState<Meeting[] | null>(null);
  const [create, setCreate] = useState(false);
  const [code, setCode] = useState('');

  const load = useCallback(() => {
    meetApi.list().then(setList).catch((e) => {
      setList([]);
      toast.error(e);
    });
  }, [toast]);
  useEffect(load, [load]);

  const copy = async (m: Meeting) => {
    try {
      await navigator.clipboard.writeText(linkOf(m));
      toast.success('Meeting link copied');
    } catch {
      toast.info(linkOf(m));
    }
  };

  const join = (e: FormEvent) => {
    e.preventDefault();
    const m = code.trim().match(/([a-z0-9]{3,}-[a-z0-9]{3,}-[a-z0-9]{3,})\/?$/i);
    const c = m ? m[1].toLowerCase() : code.trim().toLowerCase();
    if (!c) return;
    nav(`/meet/${encodeURIComponent(c)}`);
  };

  return (
    <div className="panel">
      <header className="panel-head">
        <h1>Meetings</h1>
        <div className="grow" />
        <button className="btn btn-primary" onClick={() => setCreate(true)}><Icon name="plus" size={16} /> New</button>
      </header>
      <form className="join-form" onSubmit={join}>
        <input aria-label="Meeting code or link" placeholder="Enter code or link (abc-defg-hij)" value={code} onChange={(e) => setCode(e.target.value)} />
        <button className="btn" disabled={!code.trim()}>Join</button>
      </form>
      <div className="scroll">
        {list === null && <RowSkeleton rows={3} />}
        {list?.length === 0 && <Empty icon="video" title="No meetings yet">Create one and share the link, or join with a code.</Empty>}
        <ul className="rows plain">
          {list?.map((m) => {
            const manage = m.my_role === 'host' || m.my_role === 'cohost';
            return (
              <li key={m.id} className="meet-card">
                <div className="row between">
                  <strong className="ellipsis">{m.title}</strong>
                  <span className={`status status-${m.status}`}>{m.status}</span>
                </div>
                <div className="muted small">
                  <Icon name="calendar" size={14} /> {m.scheduled_at ? fmtDateTime(m.scheduled_at) : m.started_at ? fmtDateTime(m.started_at) : fmtDateTime(m.created_at)}
                  {' · '}{m.my_role ?? 'participant'} · <span className="mono">{m.code}</span>
                </div>
                <div className="row wrap">
                  {m.status !== 'ended' && <button className="btn btn-primary" onClick={() => nav(`/meet/${m.code}`)}>{m.my_role === 'host' && m.status !== 'live' ? 'Start' : 'Join'}</button>}
                  <button className="btn" onClick={() => void copy(m)}><Icon name="copy" size={16} /> Copy link</button>
                  {manage && <button className="btn" onClick={() => nav(`/meetings/${m.code}/attendance`)}><Icon name="users" size={16} /> Attendance</button>}
                  {manage && <button className="btn" onClick={() => nav(`/meetings/${m.code}/summary`)}><Icon name="spark" size={16} /> Summary</button>}
                </div>
              </li>
            );
          })}
        </ul>
      </div>
      {create && (
        <CreateMeeting
          onClose={() => setCreate(false)}
          onCreated={(m) => {
            setCreate(false);
            setList((l) => [m, ...(l ?? [])]);
            void copy(m);
          }}
        />
      )}
    </div>
  );
}
