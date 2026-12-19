import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { errMessage } from '../api/client';
import { isPending, proApi, type SpacePreviewX } from '../api/spacesPro';
import { CategoryChip, VerifiedBadge } from '../components/spaces/bits';
import { useSpaces } from '../contexts/SpacesContext';
import { Avatar } from '../components/Avatar';
import { Loading } from '../components/Feedback';

/** Opened from an invite link: shows the name and size, never who is inside. */
export function JoinSpace() {
  const { code = '' } = useParams();
  const nav = useNavigate();
  const sp = useSpaces();
  const [p, setP] = useState<SpacePreviewX | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState('');
  const [sent, setSent] = useState(false);
  useEffect(() => {
    void proApi.preview(code).then((r) => { setP(r); setSent(!!r.pending); }).catch((e) => setErr(errMessage(e)));
  }, [code]);
  const join = async () => {
    setBusy(true);
    try {
      const s = await proApi.joinByCode(code, answer.trim() || undefined);
      if (isPending(s)) { setSent(true); setBusy(false); return; }
      await sp.reload();
      nav(`/spaces/${s.id}`, { replace: true });
    } catch (e) {
      setErr(errMessage(e));
      setBusy(false);
    }
  };
  return (
    <div className="center-fill">
      <div className="card join-card">
        {!p && !err && <Loading label="Opening invite" />}
        {err && <><h2>Invite not available</h2><p className="muted">{err}</p><Link className="btn" to="/spaces">Back</Link></>}
        {p && (
          <>
            <Avatar name={p.name} id={p.id} size={72} />
            <h2>{p.name} {p.verified && <VerifiedBadge />}</h2>
            <p className="muted">{p.kind === 'channel' ? 'Channel' : 'Community'} · {p.member_count} {p.kind === 'channel' ? 'followers' : 'members'} <CategoryChip category={p.category} /></p>
            {p.description && <p>{p.description}</p>}
            <p className="hint">Other members cannot see you. Only the admins can see who has joined.</p>
            {p.joined ? <Link className="btn btn-primary" to={`/spaces/${p.id}`}>Open</Link> : sent ? <p className="pill warn" role="status">Request sent. An admin will review it.</p> : (
              <>
                {p.join_mode === 'approval' && p.join_question && <label className="field"><span>{p.join_question}</span><input value={answer} onChange={(e) => setAnswer(e.target.value)} maxLength={500} /></label>}
                <button className="btn btn-primary" disabled={busy || (p.join_mode === 'approval' && !!p.join_question && !answer.trim())} onClick={() => void join()}>{busy ? 'Joining…' : p.join_mode === 'approval' ? 'Request to join' : p.kind === 'channel' ? 'Follow' : 'Join'}</button>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
