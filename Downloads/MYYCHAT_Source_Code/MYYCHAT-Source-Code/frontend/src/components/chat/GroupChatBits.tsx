import { useEffect, useState } from 'react';
import type { Conversation, ScheduledMsg } from '../../api/types';
import { groupsApi } from '../../api/endpoints';
import { errMessage } from '../../api/client';
import { useMe } from '../../contexts/AuthContext';
import { useRealtime } from '../../contexts/RealtimeContext';
import { useToast } from '../../contexts/ToastContext';
import { decryptMsg, encryptFor } from '../../lib/e2ee';
import { fmtDateTime } from '../../lib/util';
import { Dialog } from '../Dialog';
import { Icon } from '../Icon';
import { approveJoin, isStaff } from './GroupPanels';

const pad = (n: number) => String(n).padStart(2, '0');
const localInput = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** Schedule an already-encrypted message; the server only holds the ciphertext until send time. */
export function ScheduledDialog({ conv, initialText, onScheduled, onClose }: { conv: Conversation; initialText: string; onScheduled: () => void; onClose: () => void }) {
  const me = useMe();
  const toast = useToast();
  const [text, setText] = useState(initialText);
  const [when, setWhen] = useState(() => localInput(new Date(Date.now() + 3600_000)));
  const [rows, setRows] = useState<(ScheduledMsg & { text: string })[] | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try {
      const list = await groupsApi.scheduled(conv.id);
      setRows(await Promise.all(list.map(async (s) => {
        try {
          return { ...s, text: (await decryptMsg(conv, me.id, s)).text ?? '' };
        } catch {
          return { ...s, text: 'Unable to decrypt message' };
        }
      })));
    } catch {
      setRows([]);
    }
  };
  useEffect(() => { void load(); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conv.id]);

  const schedule = async () => {
    const t = text.trim();
    const at = new Date(when);
    if (!t) return toast.error(new Error('Write a message first'));
    if (Number.isNaN(at.getTime()) || at.getTime() < Date.now() + 10_000) return toast.error(new Error('Pick a time in the future'));
    setBusy(true);
    try {
      const sealed = await encryptFor(conv, me.id, { text: t });
      await groupsApi.schedule(conv.id, { ciphertext: sealed.ciphertext, nonce: sealed.nonce, key_version: sealed.key_version, send_at: at.toISOString() });
      toast.success('Message scheduled');
      setText('');
      onScheduled();
      await load();
    } catch (e) {
      toast.error(new Error(errMessage(e)));
    } finally {
      setBusy(false);
    }
  };
  const cancel = async (id: number) => {
    try {
      await groupsApi.cancelScheduled(id);
      await load();
    } catch (e) {
      toast.error(new Error(errMessage(e)));
    }
  };

  return (
    <Dialog title="Scheduled messages" onClose={onClose}>
      <div className="grp-form">
        <label className="field"><span>Message</span><textarea aria-label="Scheduled message text" rows={3} value={text} onChange={(e) => setText(e.target.value)} /></label>
        <label className="field"><span>Send at</span><input type="datetime-local" aria-label="Send at" value={when} onChange={(e) => setWhen(e.target.value)} /></label>
        <button className="btn btn-primary" disabled={busy} onClick={() => void schedule()}><Icon name="clock" size={16} /> Schedule</button>
        <p className="hint">The message is encrypted on this device now. The server keeps only the encrypted text and sends it at the chosen time. It uses the current group key.</p>
      </div>
      <h4 className="section-title">Waiting to send</h4>
      {!rows ? <p className="muted small">Loading…</p> : rows.length === 0 ? <p className="muted small">Nothing scheduled.</p> : (
        <ul className="rows plain" aria-label="Scheduled list">
          {rows.map((s) => (
            <li key={s.id} className="grp-sched">
              <span className="row-main"><span className="ellipsis">{s.text}</span><span className="muted small">{fmtDateTime(s.send_at)}</span></span>
              <button className="btn" aria-label={`Cancel scheduled message for ${fmtDateTime(s.send_at)}`} onClick={() => void cancel(s.id)}>Cancel</button>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}

const REASONS = ['Spam', 'Harassment', 'Inappropriate content', 'Other'];

/** Only the message id and a short reason go to the server, never the text. */
export function ReportDialog({ messageId, onClose }: { messageId: number; onClose: () => void }) {
  const toast = useToast();
  const [reason, setReason] = useState(REASONS[0]);
  const [other, setOther] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async () => {
    const r = reason === 'Other' ? other.trim() : reason;
    if (!r) return toast.error(new Error('Add a short reason'));
    setBusy(true);
    try {
      await groupsApi.report(messageId, r.slice(0, 200));
      toast.success('Reported to the group admins');
      onClose();
    } catch (e) {
      toast.error(new Error(errMessage(e)));
      setBusy(false);
    }
  };
  return (
    <Dialog title="Report message" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={busy} onClick={() => void send()}>Report</button></>}>
      <div className="grp-form">
        <label className="field"><span>Reason</span>
          <select aria-label="Report reason" value={reason} onChange={(e) => setReason(e.target.value)}>{REASONS.map((r) => <option key={r}>{r}</option>)}</select>
        </label>
        {reason === 'Other' && <label className="field"><span>Details</span><input aria-label="Report details" maxLength={200} value={other} onChange={(e) => setOther(e.target.value)} /></label>}
        <p className="hint">Only the message id and your reason are sent to the admins. The message text stays encrypted.</p>
      </div>
    </Dialog>
  );
}

/** Open join mode: while an admin/moderator device is open, it hands the group key to people who used the link. */
export function GroupAutoApprove({ conv }: { conv: Conversation }) {
  const me = useMe();
  const rt = useRealtime();
  const working = useState({ v: false })[0];
  const want = conv.type === 'group' && isStaff(conv) && conv.join_mode === 'open' && (conv.pending_requests ?? 0) > 0;
  useEffect(() => {
    if (!want || working.v) return;
    working.v = true;
    void (async () => {
      try {
        for (const r of await groupsApi.requests(conv.id)) await approveJoin(conv, r, rt.updateConv, me.id);
      } catch {
        // an admin can still approve by hand from group info
      } finally {
        working.v = false;
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [want, conv.pending_requests, conv.key_version]);
  return null;
}

const seenKey = (id: number) => `myy.welcome.${id}`;
/** Shown once to a new member: welcome message and rules. */
export function WelcomeBanner({ conv }: { conv: Conversation }) {
  const [hidden, setHidden] = useState(() => {
    try { return localStorage.getItem(seenKey(conv.id)) === '1'; } catch { return false; }
  });
  if (hidden || conv.type !== 'group' || (!conv.welcome_message && !conv.rules)) return null;
  const close = () => {
    try { localStorage.setItem(seenKey(conv.id), '1'); } catch { /* ignore */ }
    setHidden(true);
  };
  return (
    <div className="grp-welcome" role="note" aria-label="Welcome">
      <div>
        {conv.welcome_message && <strong>{conv.welcome_message}</strong>}
        {conv.rules && <p className="small">Rules: {conv.rules}</p>}
      </div>
      <button className="icon-btn sm" aria-label="Dismiss welcome" onClick={close}><Icon name="close" size={16} /></button>
    </div>
  );
}

