import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { groupsApi } from '../api/endpoints';
import { errMessage } from '../api/client';
import type { GroupJoinPreview } from '../api/types';
import { Avatar } from '../components/Avatar';
import { Loading } from '../components/Feedback';

/** Opened from a group invite link (/group/<code>). Joining sends a request that an admin approves. */
export function JoinGroup() {
  const { code = '' } = useParams();
  const nav = useNavigate();
  const [p, setP] = useState<GroupJoinPreview | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  useEffect(() => {
    void groupsApi.preview(code).then(setP).catch((e) => setErr(errMessage(e)));
  }, [code]);
  const join = async () => {
    setBusy(true);
    try {
      const r = await groupsApi.join(code);
      if (r.status === 'member' && r.conversation_id) nav(`/chats/${r.conversation_id}`, { replace: true });
      else setSent(true);
    } catch (e) {
      setErr(errMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const pending = sent || p?.request_status === 'pending';
  return (
    <div className="center-fill">
      <div className="card join-card">
        {!p && !err && <Loading label="Opening invite" />}
        {err && <><h2>Invite not available</h2><p className="muted">{err}</p><Link className="btn" to="/chats">Back to chats</Link></>}
        {p && !err && (
          <>
            <Avatar name={p.name} id={`g${code}`} size={72} />
            <h2>{p.name}</h2>
            <p className="muted">{p.member_count} members</p>
            {p.description && <p>{p.description}</p>}
            {p.is_member && p.conversation_id ? (
              <Link className="btn btn-primary" to={`/chats/${p.conversation_id}`}>Open group</Link>
            ) : pending ? (
              <p role="status" className="hint">Request sent. You will get in as soon as an admin approves it. Messages are end-to-end encrypted, so an admin device has to give you the key.</p>
            ) : (
              <>
                <button className="btn btn-primary" disabled={busy} onClick={() => void join()}>{busy ? 'Sending…' : 'Request to join'}</button>
                <p className="hint">{p.join_mode === 'open' ? 'Open group: an admin device adds you as soon as it is online.' : 'An admin has to approve your request.'}</p>
              </>
            )}
            <button className="btn" onClick={() => nav('/chats')}>Back to chats</button>
          </>
        )}
      </div>
    </div>
  );
}
