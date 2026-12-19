import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { socialApi } from '../../api/endpoints';
import type { SocialPerson, SocialProfileT, SocialRel } from '../../api/types';
import { useMe } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { Avatar } from '../Avatar';
import { Icon } from '../Icon';
import { Loading } from '../Feedback';
import { PersonRow } from './PostCard';

export function SocialSide() {
  const me = useMe();
  const nav = useNavigate();
  const toast = useToast();
  const [p, setP] = useState<SocialProfileT | null>(null);
  const [sugg, setSugg] = useState<SocialPerson[] | null>(null);
  useEffect(() => { socialApi.me().then(setP).catch(() => {}); socialApi.suggestions().then((l) => setSugg(l.slice(0, 4))).catch(() => setSugg([])); }, []);
  const setRel = (id: number, r: SocialRel) => setSugg((l) => l && l.map((x) => (x.id === id ? { ...x, relationship: r } : x)));
  const lock = async (v: boolean) => {
    try {
      setP(await socialApi.updateMe({ is_private: v }));
      toast.success(v ? 'Your account is now private' : 'Your account is now public');
    } catch (e) {
      toast.error(e);
    }
  };
  return (
    <div className="panel">
      <header className="panel-head"><h2>Social</h2></header>
      {!p ? <Loading /> : (
        <div className="soc-side">
          <button className="soc-me" onClick={() => nav(`/feed/u/${p.handle}`)} aria-label="Open my profile">
            <Avatar name={me.name} src={me.avatar_url} id={me.id} size={52} />
            <span><strong>{me.name}</strong><small className="muted">@{p.handle}</small></span>
          </button>
          <dl className="soc-stats">
            <div><dt>Followers</dt><dd>{p.followers}</dd></div>
            <div><dt>Following</dt><dd>{p.following}</dd></div>
          </dl>
          <label className="toggle-row"><span><b>Private account</b><small>{p.is_private ? 'Only approved followers see your posts. New followers must ask.' : 'Anyone on MYYCHAT can see your posts and follow you.'}</small></span>
            <input type="checkbox" role="switch" checked={p.is_private} onChange={(e) => void lock(e.target.checked)} /></label>
          {(p.pending_requests ?? 0) > 0 && <button className="btn btn-sm" onClick={() => nav('/feed')}><Icon name="user" size={15} /> {p.pending_requests} follow request{p.pending_requests === 1 ? '' : 's'}. Open Discover</button>}
          {sugg && sugg.length > 0 && (
            <section className="soc-card" aria-label="Who to follow">
              <h3>Who to follow</h3>
              <ul className="soc-people">{sugg.map((u) => <PersonRow key={u.id} u={u} onChange={(r) => setRel(u.id, r)} />)}</ul>
            </section>
          )}
          <p className="soc-note"><Icon name="info" size={14} /> Your handle and name show here only because you opened the Feed. Your phone number and email are never shown.</p>
        </div>
      )}
    </div>
  );
}
