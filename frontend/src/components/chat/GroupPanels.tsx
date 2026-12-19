import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { Conversation, GroupAuditRow, GroupJoinRequestRow, GroupReportRow } from '../../api/types';
import { convApi, groupsApi, type GroupSettingsBody } from '../../api/endpoints';
import { errMessage } from '../../api/client';
import { useMe } from '../../contexts/AuthContext';
import { useRealtime } from '../../contexts/RealtimeContext';
import { useToast } from '../../contexts/ToastContext';
import { getGroupKey, getIdentity, getPeerPublic } from '../../lib/e2ee';
import { wrapGroupKey } from '../../lib/crypto';
import { memberName } from '../../lib/conv';
import { fmtDateTime } from '../../lib/util';
import { Avatar } from '../Avatar';
import { Icon } from '../Icon';

export const TTL_OPTIONS: [number, string][] = [[0, 'Off'], [86400, '24 hours'], [604800, '7 days'], [7776000, '90 days']];
export const SLOW_OPTIONS: [number, string][] = [[0, 'Off'], [5, '5 seconds'], [10, '10 seconds'], [30, '30 seconds'], [60, '1 minute'], [300, '5 minutes'], [900, '15 minutes'], [3600, '1 hour']];
export const MUTE_OPTIONS: [string, string][] = [['', 'Mute...'], ['3600', '1 hour'], ['28800', '8 hours'], ['86400', '24 hours'], ['604800', '7 days'], ['off', 'Unmute']];

export const ttlLabel = (s: number) => TTL_OPTIONS.find(([v]) => v === s)?.[1] ?? `${s}s`;
export const isStaff = (c: Conversation) => c.my_role === 'admin' || c.my_role === 'moderator';

const ACTIONS: Record<string, string> = {
  member_muted: 'muted', member_unmuted: 'unmuted', member_removed: 'removed', member_added: 'added',
  role_changed: 'changed the role of', settings_changed: 'changed settings', invite_created: 'created the invite link',
  invite_reset: 'reset the invite link', invite_revoked: 'turned off the invite link', request_approved: 'approved the join request of',
  request_denied: 'declined the join request of', message_deleted: 'deleted a message from',
};

/** Wrap the current group key for a requester (same mechanism as adding a member) and approve. */
export async function approveJoin(conv: Conversation, req: GroupJoinRequestRow, updateConv: (c: Conversation) => void, meId: number) {
  const id = getIdentity();
  if (!id) throw new Error('Encryption key unavailable');
  const gk = getGroupKey(conv, meId, conv.key_version);
  const w = wrapGroupKey(gk, await getPeerPublic(req.user.id), id.secretKey, id.publicKey);
  const r = await groupsApi.approve(conv.id, req.id, { [String(conv.key_version)]: w });
  updateConv(r.conversation);
}

function Section({ title, badge, children }: { title: string; badge?: number; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="grp-sec" onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary>
        <span>{title}</span>
        {!!badge && <i className="badge" aria-label={`${badge} pending`}>{badge}</i>}
      </summary>
      {open && <div className="grp-sec-body">{children}</div>}
    </details>
  );
}

/** Description, rules and welcome message, shown to every member. */
export function GroupAbout({ conv }: { conv: Conversation }) {
  const has = conv.description || conv.rules || conv.welcome_message || conv.disappear_ttl || conv.slow_mode_seconds;
  if (!has) return null;
  return (
    <div className="grp-about">
      {conv.description && <p className="grp-desc">{conv.description}</p>}
      {conv.rules && <details className="grp-rules"><summary>Group rules</summary><p>{conv.rules}</p></details>}
      {conv.welcome_message && <p className="muted small"><Icon name="heart" size={13} /> {conv.welcome_message}</p>}
      <p className="chips-line">
        {!!conv.disappear_ttl && <span className="grp-pill"><Icon name="clock" size={12} /> Messages disappear after {ttlLabel(conv.disappear_ttl)}</span>}
        {!!conv.slow_mode_seconds && <span className="grp-pill"><Icon name="gauge" size={12} /> Slow mode {conv.slow_mode_seconds}s</span>}
      </p>
      <p className="hint">Description, rules and welcome message are visible to the server (not end-to-end encrypted).</p>
    </div>
  );
}

export function GroupAdminPanels({ conv }: { conv: Conversation }) {
  const admin = conv.my_role === 'admin';
  return (
    <div className="grp-admin">
      {admin && <Section title="Group settings"><SettingsForm conv={conv} /></Section>}
      {admin && <Section title="Invite link"><InviteLink conv={conv} /></Section>}
      {isStaff(conv) && <Section title="Join requests" badge={conv.pending_requests}><Requests conv={conv} /></Section>}
      {isStaff(conv) && <Section title="Reported messages"><Reports conv={conv} /></Section>}
      {admin && <Section title="Activity log"><AuditLog conv={conv} /></Section>}
    </div>
  );
}

function useRun() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<void>, ok?: string) => {
    setBusy(true);
    try {
      await fn();
      if (ok) toast.success(ok);
    } catch (e) {
      toast.error(new Error(errMessage(e)));
    } finally {
      setBusy(false);
    }
  };
  return { busy, run };
}

function SettingsForm({ conv }: { conv: Conversation }) {
  const rt = useRealtime();
  const { busy, run } = useRun();
  const [desc, setDesc] = useState(conv.description ?? '');
  const [rules, setRules] = useState(conv.rules ?? '');
  const [welcome, setWelcome] = useState(conv.welcome_message ?? '');
  const save = (b: GroupSettingsBody, ok = 'Saved') => run(async () => rt.updateConv(await groupsApi.settings(conv.id, b)), ok);
  const dirty = desc !== (conv.description ?? '') || rules !== (conv.rules ?? '') || welcome !== (conv.welcome_message ?? '');
  return (
    <form className="grp-form" onSubmit={(e) => { e.preventDefault(); void save({ description: desc, rules, welcome_message: welcome }); }}>
      <label className="field"><span>Description</span><textarea aria-label="Group description" rows={2} maxLength={500} value={desc} onChange={(e) => setDesc(e.target.value)} /></label>
      <label className="field"><span>Rules</span><textarea aria-label="Group rules" rows={3} maxLength={2000} value={rules} onChange={(e) => setRules(e.target.value)} /></label>
      <label className="field"><span>Welcome message</span><textarea aria-label="Welcome message" rows={2} maxLength={500} value={welcome} onChange={(e) => setWelcome(e.target.value)} /></label>
      <button className="btn btn-primary" disabled={busy || !dirty}>Save text</button>
      <p className="hint">Plain text, visible to the server. Do not put secrets here.</p>
      <label className="field inline"><span>Who can join by link</span>
        <select aria-label="Join mode" disabled={busy} value={conv.join_mode ?? 'approval'} onChange={(e) => void save({ join_mode: e.target.value as 'open' | 'approval' })}>
          <option value="approval">Admins approve each request</option>
          <option value="open">Anyone with the link (an admin device adds them)</option>
        </select>
      </label>
      <label className="field inline"><span>Slow mode</span>
        <select aria-label="Slow mode" disabled={busy} value={conv.slow_mode_seconds ?? 0} onChange={(e) => void save({ slow_mode_seconds: Number(e.target.value) })}>
          {SLOW_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </label>
      <label className="field inline"><span>Disappearing messages</span>
        <select aria-label="Disappearing messages" disabled={busy} value={conv.disappear_ttl ?? 0} onChange={(e) => void save({ disappear_ttl: Number(e.target.value) })}>
          {TTL_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </label>
      <p className="hint">Slow mode applies to everyone except admins. Disappearing messages apply to new messages only.</p>
    </form>
  );
}

function InviteLink({ conv }: { conv: Conversation }) {
  const rt = useRealtime();
  const { busy, run } = useRun();
  const code = conv.invite_code;
  const link = code ? `${window.location.origin}/group/${code}` : '';
  const create = () => run(async () => { await groupsApi.invite(conv.id); rt.updateConv(await convApi.get(conv.id)); }, code ? 'Link reset. The old link no longer works.' : 'Invite link created');
  const revoke = () => run(async () => { await groupsApi.revokeInvite(conv.id); rt.updateConv(await convApi.get(conv.id)); }, 'Invite link turned off');
  return (
    <div className="grp-form">
      {code ? (
        <>
          <input className="grp-link" readOnly aria-label="Invite link" value={link} onFocus={(e) => e.currentTarget.select()} />
          <div className="row wrap">
            <button className="btn" onClick={() => void navigator.clipboard?.writeText(link)}><Icon name="copy" size={16} /> Copy link</button>
            <button className="btn" disabled={busy} onClick={() => void create()}><Icon name="refresh" size={16} /> Reset link</button>
            <button className="btn btn-danger" disabled={busy} onClick={() => void revoke()}>Turn off</button>
          </div>
        </>
      ) : <button className="btn btn-primary" disabled={busy} onClick={() => void create()}><Icon name="link" size={16} /> Create invite link</button>}
      <p className="hint">New people send a join request. Because chats are end-to-end encrypted, an admin or moderator device has to hand them the group key, so they get in once an admin is online.</p>
    </div>
  );
}

function Requests({ conv }: { conv: Conversation }) {
  const me = useMe();
  const rt = useRealtime();
  const { busy, run } = useRun();
  const [rows, setRows] = useState<GroupJoinRequestRow[] | null>(null);
  const load = useCallback(() => { void groupsApi.requests(conv.id).then(setRows).catch(() => setRows([])); }, [conv.id]);
  useEffect(load, [load, conv.pending_requests]);
  if (!rows) return <p className="muted small">Loading…</p>;
  if (!rows.length) return <p className="muted small">No pending requests.</p>;
  return (
    <ul className="rows plain">
      {rows.map((r) => (
        <li key={r.id} className="user-row">
          <Avatar name={r.user.name} src={r.user.avatar_url} id={r.user.id} size={32} />
          <span className="row-main"><strong className="ellipsis">{r.user.name}</strong><span className="muted small">{fmtDateTime(r.created_at)}</span></span>
          <button className="btn btn-primary" aria-label={`Approve ${r.user.name}`} disabled={busy} onClick={() => void run(async () => { await approveJoin(conv, r, rt.updateConv, me.id); load(); }, `${r.user.name} joined`)}>Approve</button>
          <button className="btn" aria-label={`Deny ${r.user.name}`} disabled={busy} onClick={() => void run(async () => { await groupsApi.deny(conv.id, r.id); load(); rt.updateConv(await convApi.get(conv.id)); })}>Deny</button>
        </li>
      ))}
    </ul>
  );
}

function Reports({ conv }: { conv: Conversation }) {
  const rt = useRealtime();
  const { busy, run } = useRun();
  const [rows, setRows] = useState<GroupReportRow[] | null>(null);
  const load = useCallback(() => { void groupsApi.reports(conv.id).then(setRows).catch(() => setRows([])); }, [conv.id]);
  useEffect(load, [load]);
  if (!rows) return <p className="muted small">Loading…</p>;
  if (!rows.length) return <p className="muted small">No open reports.</p>;
  return (
    <ul className="rows plain">
      {rows.map((r) => {
        // the text is only readable on this device, from the already-decrypted chat; the server only sent ids
        const m = (rt.messages[conv.id] ?? []).find((x) => x.id === r.message_id);
        return (
          <li key={r.id} className="grp-report">
            <span><strong>{r.reporter.name}</strong> reported {memberName(conv, r.sender_id)}: <em>{r.reason}</em></span>
            <span className="muted small ellipsis">{m ? (m.deleted ? 'Message deleted' : m.payload?.text || 'Attachment') : 'Message not loaded on this device'}</span>
            <span className="row wrap">
              <button className="btn" onClick={() => { document.getElementById(`m-${r.message_id}`)?.scrollIntoView({ block: 'center' }); }}>Show</button>
              {!!m && !m.deleted && <button className="btn btn-danger" disabled={busy} onClick={() => void run(async () => { await rt.remove(m); }, 'Message deleted')}>Delete message</button>}
              <button className="btn" disabled={busy} onClick={() => void run(async () => { await groupsApi.resolveReport(conv.id, r.id); load(); })}>Dismiss</button>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function AuditLog({ conv }: { conv: Conversation }) {
  const [rows, setRows] = useState<GroupAuditRow[] | null>(null);
  const [more, setMore] = useState(false);
  const last = useRef<number | undefined>(undefined);
  const load = useCallback((before?: number) => {
    void groupsApi.audit(conv.id, before).then((p) => {
      setRows((old) => (before && old ? [...old, ...p.results] : p.results));
      setMore(p.has_more);
      last.current = p.results[p.results.length - 1]?.id;
    }).catch(() => setRows([]));
  }, [conv.id]);
  useEffect(() => load(), [load]);
  if (!rows) return <p className="muted small">Loading…</p>;
  if (!rows.length) return <p className="muted small">Nothing yet.</p>;
  return (
    <>
      <ul className="rows plain grp-log" aria-label="Activity log">
        {rows.map((r) => (
          <li key={r.id}>
            <span><strong>{r.actor?.name ?? 'Someone'}</strong> {ACTIONS[r.action] ?? r.action}{r.target ? <> <strong>{r.target.name}</strong></> : null}{r.detail ? <span className="muted"> ({r.detail})</span> : null}</span>
            <time className="muted small">{fmtDateTime(r.created_at)}</time>
          </li>
        ))}
      </ul>
      {more && <button className="btn" onClick={() => load(last.current)}>Show older</button>}
    </>
  );
}
