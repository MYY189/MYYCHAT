import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { errMessage } from '../api/client';
import { isPending, proApi, type PublicPage } from '../api/spacesPro';
import { useAuth } from '../contexts/AuthContext';
import { Avatar } from '../components/Avatar';
import { Loading } from '../components/Feedback';
import { CategoryChip, VerifiedBadge } from '../components/spaces/bits';
import { fmtDateTime } from '../lib/util';

/** A public channel that anyone can read without signing in. */
export function PublicChannel() {
  const { id = '' } = useParams();
  const nav = useNavigate();
  const { status } = useAuth();
  const [page, setPage] = useState<PublicPage | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  useEffect(() => {
    setPage(null);
    setErr(null);
    void proApi.publicPage(Number(id)).then(setPage).catch((e) => setErr(errMessage(e)));
    document.title = 'Channel';
  }, [id]);
  useEffect(() => { if (page) document.title = page.name; }, [page]);

  const follow = async () => {
    if (!page) return;
    if (status !== 'authed') { nav(`/login?next=${encodeURIComponent(`/c/${page.id}`)}`); return; }
    setBusy(true);
    try {
      const r = await proApi.joinPublic(page.id);
      if (isPending(r)) { setSent(true); setBusy(false); return; }
      nav(`/spaces/${page.id}`);
    } catch (e) {
      setErr(errMessage(e));
      setBusy(false);
    }
  };

  if (!page && !err) return <Loading label="Opening channel" />;
  if (!page) return <div className="center-fill"><div className="card join-card"><h2>Channel not found</h2><p className="muted">{err}</p><Link className="btn" to="/">Home</Link></div></div>;
  return (
    <main className="sx-public">
      <header className="sx-public-head">
        <Avatar name={page.name} id={page.id} size={72} />
        <div className="grow">
          <h1>{page.name} {page.verified && <VerifiedBadge size={22} />}</h1>
          <p className="muted">Channel · {page.follower_count} {page.follower_count === 1 ? 'follower' : 'followers'} <CategoryChip category={page.category} /></p>
          {page.description && <p>{page.description}</p>}
        </div>
        {sent ? <span className="pill warn" role="status">Request sent</span> : <button className="btn btn-primary" disabled={busy} onClick={() => void follow()}>{page.join_mode === 'approval' ? 'Request to follow' : 'Follow'}</button>}
      </header>
      {err && <p className="field-error" role="alert">{err}</p>}
      {status !== 'authed' && <p className="hint">You can read this channel without an account. Sign in to follow it.</p>}
      <section className="sx-public-posts" aria-label="Latest posts">
        {page.posts.length === 0 && <p className="hint center-text">No posts yet.</p>}
        {page.posts.map((p) => (
          <article key={p.id} className="space-post">
            <div className="post-meta"><time>{fmtDateTime(p.created_at)}</time></div>
            {p.text && <p className="post-text">{p.text}</p>}
            {p.media.length > 0 && (
              <div className={`pm-grid n${Math.min(p.media.length, 4)}`}>
                {p.media.map((m) => <img key={m.id} src={m.url} alt={m.name} loading="lazy" />)}
              </div>
            )}
            {p.has_more_media && <small className="muted">More files after you follow.</small>}
            {Object.keys(p.reactions).length > 0 && <div className="reacts">{Object.entries(p.reactions).map(([e, n]) => <span key={e} className="react">{e}<i>{n}</i></span>)}</div>}
          </article>
        ))}
      </section>
    </main>
  );
}
