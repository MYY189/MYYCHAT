import { useCallback, useEffect, useState } from 'react';
import { proApi, isAdminRole, type BanRow, type JoinRequestRow, type ModLogRow, type ProMemberRow, type ReportRow, type SpaceX } from '../../api/spacesPro';
import { useSpaces } from '../../contexts/SpacesContext';
import { useToast } from '../../contexts/ToastContext';
import { fmtDateTime } from '../../lib/util';
import { Avatar } from '../Avatar';
import { ConfirmDialog } from '../ConfirmDialog';
import { ReasonDialog, Sheet, Tabs } from './bits';

type T = 'reports' | 'requests' | 'members' | 'bans' | 'log';

/** Staff tools: reports, join requests, member actions, bans and the activity log. */
export function ModerationSheet({ space, onClose }: { space: SpaceX; onClose: () => void }) {
  const toast = useToast();
  const sp = useSpaces();
  const admin = isAdminRole(space.my_role);
  const [tab, setTab] = useState<T>('reports');
  const [reports, setReports] = useState<ReportRow[] | null>(null);
  const [reqs, setReqs] = useState<JoinRequestRow[] | null>(null);
  const [members, setMembers] = useState<ProMemberRow[] | null>(null);
  const [bans, setBans] = useState<BanRow[] | null>(null);
  const [log, setLog] = useState<ModLogRow[] | null>(null);
  const [q, setQ] = useState('');
  const [ban, setBan] = useState<ProMemberRow | null>(null);
  const [kick, setKick] = useState<ProMemberRow | null>(null);

  const load = useCallback(async (t: T) => {
    try {
      if (t === 'reports') setReports(await proApi.reports(space.id));
      if (t === 'requests') setReqs(await proApi.joinRequests(space.id));
      if (t === 'members') setMembers(await proApi.members(space.id));
      if (t === 'bans') setBans(await proApi.bans(space.id));
      if (t === 'log') setLog(await proApi.modlog(space.id));
    } catch (e) {
      toast.error(e);
    }
  }, [space.id, toast]);
  useEffect(() => { void load(tab); }, [tab, load]);

  const run = async (fn: () => Promise<unknown>, t: T, ok?: string) => {
    try {
      await fn();
      if (ok) toast.success(ok);
      await Promise.all([load(t), sp.reload()]);
    } catch (e) {
      toast.error(e);
    }
  };

  const tabs: { id: T; label: string; badge?: number }[] = [
    { id: 'reports', label: 'Reports', badge: space.open_reports }, { id: 'requests', label: 'Join requests', badge: space.pending_requests },
    ...(admin ? [{ id: 'members' as const, label: 'Members' }] : []), { id: 'bans', label: 'Bans' }, ...(admin ? [{ id: 'log' as const, label: 'Activity log' }] : []),
  ];
  const shown = (members ?? []).filter((m) => m.name.toLowerCase().includes(q.toLowerCase()) || m.email.toLowerCase().includes(q.toLowerCase()));

  return (
    <Sheet title="Moderation" onClose={onClose}>
      <Tabs tabs={tabs} value={tab} onChange={setTab} label="Moderation sections" />

      {tab === 'reports' && (
        !reports ? <p className="hint">Loading…</p> : reports.length === 0 ? <p className="hint">No open reports. Nice and quiet.</p> : (
          <ul className="plain-list sx-list">
            {reports.map((r) => (
              <li key={r.id} className="sx-card">
                <small className="muted">{r.kind === 'comment' ? 'Reply' : 'Post'} reported by {r.reporter} · {fmtDateTime(r.created_at)}</small>
                <p className="sx-quote">{r.text || '(no text)'}</p>
                {r.reason && <p><b>Reason:</b> {r.reason}</p>}
                <div className="row wrap">
                  <button className="btn btn-sm" onClick={() => void run(() => proApi.resolveReport(space.id, r.id, false), 'reports', 'Dismissed')}>Dismiss</button>
                  <button className="btn btn-sm btn-danger" onClick={() => void run(() => proApi.resolveReport(space.id, r.id, true), 'reports', 'Removed')}>Remove {r.kind === 'comment' ? 'reply' : 'post'}</button>
                </div>
              </li>
            ))}
          </ul>
        )
      )}

      {tab === 'requests' && (
        !reqs ? <p className="hint">Loading…</p> : reqs.length === 0 ? <p className="hint">No one is waiting to join.</p> : (
          <ul className="plain-list sx-list">
            {reqs.map((r) => (
              <li key={r.id} className="sx-card">
                <div className="row"><Avatar name={r.name} src={r.avatar_url} id={r.user_id} size={32} /><b className="grow">{r.name}</b><small className="muted">{fmtDateTime(r.created_at)}</small></div>
                {space.join_question && <p className="muted">{space.join_question}</p>}
                <p className="sx-quote">{r.answer || '(no answer)'}</p>
                <div className="row wrap">
                  <button className="btn btn-sm btn-primary" aria-label={`Approve ${r.name}`} onClick={() => void run(() => proApi.approve(space.id, r.id), 'requests', 'Approved')}>Approve</button>
                  <button className="btn btn-sm" aria-label={`Deny ${r.name}`} onClick={() => void run(() => proApi.deny(space.id, r.id), 'requests', 'Denied')}>Deny</button>
                </div>
              </li>
            ))}
          </ul>
        )
      )}

      {tab === 'members' && (
        <>
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search members" aria-label="Search members to moderate" />
          {!members ? <p className="hint">Loading…</p> : (
            <ul className="plain-list sx-list">
              {shown.map((m) => {
                const plain = m.role === 'member' || m.role === 'editor';
                return (
                  <li key={m.user_id} className="sx-card">
                    <div className="row"><Avatar name={m.name} src={m.avatar_url} id={m.user_id} size={32} /><div className="grow"><b>{m.name}</b> {m.muted && <span className="pill warn">Muted</span>}<small className="muted block">{m.role}</small></div></div>
                    {plain && (
                      <div className="row wrap">
                        {m.muted ? <button className="btn btn-sm" aria-label={`Unmute ${m.name}`} onClick={() => void run(() => proApi.moderate(space.id, m.user_id, { action: 'unmute' }), 'members', 'Unmuted')}>Unmute</button> : (
                          [[1, '1 h'], [24, '24 h'], [168, '7 d']].map(([h, l]) => (
                            <button key={h} className="btn btn-sm" aria-label={`Mute ${m.name} for ${l}`} onClick={() => void run(() => proApi.moderate(space.id, m.user_id, { action: 'mute', hours: h as number }), 'members', `Muted for ${l}`)}>Mute {l}</button>
                          ))
                        )}
                        <button className="btn btn-sm" aria-label={`Kick ${m.name}`} onClick={() => setKick(m)}>Kick</button>
                        <button className="btn btn-sm btn-danger" aria-label={`Ban ${m.name}`} onClick={() => setBan(m)}>Ban</button>
                      </div>
                    )}
                  </li>
                );
              })}
              {shown.length === 0 && <li className="hint">No one matches.</li>}
            </ul>
          )}
        </>
      )}

      {tab === 'bans' && (
        !bans ? <p className="hint">Loading…</p> : bans.length === 0 ? <p className="hint">No one is banned.</p> : (
          <ul className="plain-list sx-list">
            {bans.map((b) => (
              <li key={b.user_id} className="sx-card row">
                <div className="grow"><b>{b.name}</b><small className="muted block">{b.reason || 'No reason'} · {fmtDateTime(b.created_at)}</small></div>
                <button className="btn btn-sm" aria-label={`Unban ${b.name}`} onClick={() => void run(() => proApi.unban(space.id, b.user_id), 'bans', 'Unbanned')}>Unban</button>
              </li>
            ))}
          </ul>
        )
      )}

      {tab === 'log' && (
        !log ? <p className="hint">Loading…</p> : log.length === 0 ? <p className="hint">Nothing logged yet.</p> : (
          <ul className="plain-list sx-log" aria-label="Activity log">
            {log.map((e) => (
              <li key={e.id}><small className="muted">{fmtDateTime(e.created_at)}</small> <b>{e.actor ?? 'Someone'}</b> {e.action.replace(/_/g, ' ')}{e.target ? ` · ${e.target}` : ''}{e.detail ? ` (${e.detail})` : ''}</li>
            ))}
          </ul>
        )
      )}

      {kick && <ConfirmDialog title={`Kick ${kick.name}?`} body="They are removed now and can join again with a link." confirmLabel="Kick" onClose={() => setKick(null)} onConfirm={async () => { await run(() => proApi.moderate(space.id, kick.user_id, { action: 'kick' }), 'members', 'Removed'); setKick(null); }} />}
      {ban && <ReasonDialog title={`Ban ${ban.name}?`} label="Reason (optional)" cta="Ban" danger onSubmit={async (reason) => { await run(() => proApi.moderate(space.id, ban.user_id, { action: 'ban', reason }), 'members', 'Banned'); }} onClose={() => setBan(null)} />}
    </Sheet>
  );
}
