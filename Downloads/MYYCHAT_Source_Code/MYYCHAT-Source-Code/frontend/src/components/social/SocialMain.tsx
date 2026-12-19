import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { socialApi, spacesApi } from '../../api/endpoints';
import type { SpacePreview, SocialPage, SocialPerson, SocialPostT, SocialProfileT, SocialRel, SocialThread, SocialUser } from '../../api/types';
import { useMe } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { Avatar } from '../Avatar';
import { Icon } from '../Icon';
import { Dialog } from '../Dialog';
import { SocialSide } from './SocialSide';
import { Empty, Loading } from '../Feedback';
import { FeedSearch, ChannelRow } from './FeedSearch';
import { BannerDialog, ProfileBanner } from './ProfileBanner';
import { Composer, FollowButton, PersonRow, PostCard, PostSkeleton } from './PostCard';

/** Loads pages of posts and keeps them editable in place. */
function usePosts(load: (before?: number | null) => Promise<SocialPage>, deps: unknown[]) {
  const toast = useToast();
  const [posts, setPosts] = useState<SocialPostT[] | null>(null);
  const [next, setNext] = useState<number | null>(null);
  const [more, setMore] = useState(false);
  useEffect(() => {
    let live = true;
    setPosts(null);
    load().then((r) => { if (live) { setPosts(r.posts); setNext(r.next); } }).catch((e) => { if (live) { setPosts([]); toast.error(e); } });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  const loadMore = async () => {
    if (!next) return;
    setMore(true);
    try {
      const r = await load(next);
      setPosts((p) => [...(p ?? []), ...r.posts]);
      setNext(r.next);
    } catch (e) {
      toast.error(e);
    } finally {
      setMore(false);
    }
  };
  const change = (p: SocialPostT) => setPosts((l) => (l ? l.map((x) => (x.id === p.id ? p : x)) : l));
  const remove = (id: number) => setPosts((l) => (l ? l.filter((x) => x.id !== id) : l));
  const add = (p: SocialPostT) => setPosts((l) => [p, ...(l ?? [])]);
  return { posts, next, more, loadMore, change, remove, add };
}

function PostList({ s, empty }: { s: ReturnType<typeof usePosts>; empty: string }) {
  if (!s.posts) return <PostSkeleton />;
  if (s.posts.length === 0) return <div className="soc-empty"><Icon name="heart" size={26} /><p>{empty}</p></div>;
  return (
    <>
      {s.posts.map((p) => <PostCard key={p.id} post={p} onChange={s.change} onDelete={s.remove} />)}
      {s.next && <button className="btn soc-more" disabled={s.more} onClick={() => void s.loadMore()}>{s.more ? 'Loading…' : 'Load more'}</button>}
    </>
  );
}

function Discover() {
  const toast = useToast();
  const [q, setQ] = useState('');
  const [found, setFound] = useState<SocialPerson[] | null>(null);
  const [sugg, setSugg] = useState<SocialPerson[] | null>(null);
  const [reqs, setReqs] = useState<SocialUser[]>([]);
  const [chans, setChans] = useState<SpacePreview[] | null>(null);
  useEffect(() => {
    socialApi.suggestions().then(setSugg).catch(() => setSugg([]));
    socialApi.requests().then(setReqs).catch(() => {});
    spacesApi.discover('').then((r) => setChans(r.filter((x) => x.kind === 'channel').slice(0, 6))).catch(() => setChans([]));
  }, []);
  useEffect(() => {
    if (q.trim().length < 2) { setFound(null); return; }
    const t = window.setTimeout(() => socialApi.search(q.trim()).then(setFound).catch(() => setFound([])), 250);
    return () => window.clearTimeout(t);
  }, [q]);
  const setRel = (list: SocialPerson[] | null, set: (l: SocialPerson[]) => void) => (id: number, r: SocialRel) => list && set(list.map((x) => (x.id === id ? { ...x, relationship: r } : x)));
  const answer = async (u: SocialUser, accept: boolean) => {
    try {
      await socialApi.answer(u.id, accept);
      setReqs((l) => l.filter((x) => x.id !== u.id));
      toast.success(accept ? `${u.name} can now see your posts` : 'Request declined');
    } catch (e) {
      toast.error(e);
    }
  };
  return (
    <div className="soc-discover">
      <label className="search-box"><Icon name="search" size={18} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search people by name or @handle" aria-label="Search people" /></label>
      {found && (
        <section aria-label="Search results">
          {found.length === 0 ? <p className="soc-empty">No one found. People appear here after they open the Feed.</p> : (
            <ul className="soc-people">{found.map((u) => <PersonRow key={u.id} u={u} onChange={(r) => setRel(found, setFound)(u.id, r)} />)}</ul>
          )}
        </section>
      )}
      {reqs.length > 0 && (
        <section aria-label="Follow requests">
          <h3>Follow requests ({reqs.length})</h3>
          <ul className="soc-people">
            {reqs.map((u) => (
              <PersonRow key={u.id} u={u} onChange={() => {}} extra={
                <span className="soc-req">
                  <button className="btn btn-primary btn-sm" onClick={() => void answer(u, true)}>Accept</button>
                  <button className="btn btn-sm" onClick={() => void answer(u, false)}>Decline</button>
                </span>} />
            ))}
          </ul>
        </section>
      )}
      {chans && chans.length > 0 && (
        <section aria-label="Channels to follow">
          <h3>Channels to follow</h3>
          <ul className="soc-people">{chans.map((c) => <ChannelRow key={c.id} c={c} onJoined={(n) => setChans((l) => l && l.map((x) => (x.id === n.id ? n : x)))} />)}</ul>
        </section>
      )}
      <section aria-label="Suggested people">
        <h3>Suggested for you</h3>
        {!sugg ? <Loading /> : sugg.length === 0 ? <p className="soc-empty">No suggestions yet. Follow a few people and check back.</p> : (
          <ul className="soc-people">{sugg.map((u) => <PersonRow key={u.id} u={u} onChange={(r) => setRel(sugg, setSugg)(u.id, r)} />)}</ul>
        )}
      </section>
    </div>
  );
}

function Timeline() {
  const [tab, setTab] = useState<'foryou' | 'following' | 'mentions' | 'discover'>('foryou');
  const [q, setQ] = useState('');
  const s = usePosts((b) => socialApi.feed(tab === 'following' ? 'following' : tab === 'mentions' ? 'mentions' : 'foryou', b), [tab]);
  const searching = q.trim().length > 0;
  return (
    <>
      <FeedSearch q={q} setQ={setQ} />
      {!searching && <><div className="tabs soc-tabs" role="tablist">
        {(['foryou', 'following', 'mentions', 'discover'] as const).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>{t === 'foryou' ? 'For you' : t === 'following' ? 'Following' : t === 'mentions' ? 'Mentions' : 'Discover'}</button>
        ))}
      </div>
      {tab === 'discover' ? <Discover /> : (
        <>
          {tab !== 'mentions' && <Composer placeholder="What's new?" onPosted={s.add} />}
          <p className="soc-note"><Icon name="info" size={14} /> Posts are not end-to-end encrypted. Public accounts are visible to everyone on MYYCHAT; private accounts only to approved followers.</p>
          <PostList s={s} empty={tab === 'following' ? 'Follow people to fill this feed. Try the Discover tab.' : tab === 'mentions' ? 'Nobody has tagged you yet. Posts that tag you with @ show up here.' : 'Nothing here yet. Be the first to post.'} />
        </>
      )}</>}
    </>
  );
}

/** One reply with its own Reply button, an inline composer and (on demand) its own replies, so a conversation can go several levels deep. */
function ReplyNode({ post, depth, onChange, onDelete }: { post: SocialPostT; depth: number; onChange: (p: SocialPostT) => void; onDelete: (id: number) => void }) {
  const nav = useNavigate();
  const [cur, setCur] = useState(post);
  const [open, setOpen] = useState(false);
  const [writing, setWriting] = useState(false);
  const [kids, setKids] = useState<SocialPostT[] | null>(null);
  const loadKids = async () => {
    try { setKids((await socialApi.thread(cur.id)).replies); } catch { setKids([]); }
  };
  const toggle = async () => {
    if (depth >= 3) { nav(`/feed/post/${cur.id}`); return; }
    if (!open && kids === null) await loadKids();
    setOpen((v) => !v);
  };
  const patch = (p: SocialPostT) => { setCur(p); onChange(p); };
  return (
    <div className="soc-node" data-depth={depth}>
      <PostCard post={cur} onChange={patch} onDelete={onDelete} onReply={() => setWriting((w) => !w)} />
      {writing && (
        <div className="soc-inline-reply">
          <Composer parentId={cur.id} placeholder={`Reply to ${cur.author.name}`} onPosted={(r) => {
            setWriting(false);
            setCur((c) => ({ ...c, reply_count: c.reply_count + 1 }));
            if (kids === null) void socialApi.thread(cur.id).then((t) => setKids(t.replies)).catch(() => setKids([r]));
            else setKids([...kids, r]);
            setOpen(true);
          }} />
        </div>
      )}
      {cur.reply_count > 0 && (
        <button type="button" className="soc-more-replies" aria-expanded={open} onClick={() => void toggle()}>
          {open ? 'Hide replies' : depth >= 3 ? `Continue thread (${cur.reply_count})` : `View ${cur.reply_count} repl${cur.reply_count === 1 ? 'y' : 'ies'}`}
        </button>
      )}
      {open && kids && (
        <div className="soc-children">
          {kids.map((k) => (
            <ReplyNode key={k.id} post={k} depth={depth + 1} onChange={() => {}} onDelete={(id) => { setKids((l) => (l ?? []).filter((x) => x.id !== id)); setCur((c) => ({ ...c, reply_count: Math.max(0, c.reply_count - 1) })); }} />
          ))}
        </div>
      )}
    </div>
  );
}

function ThreadPage({ id }: { id: number | string }) {
  const nav = useNavigate();
  const toast = useToast();
  const [t, setT] = useState<SocialThread | null>(null);
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    setT(null);
    setMissing(false);
    socialApi.thread(id).then(setT).catch(() => setMissing(true));
  }, [id]);
  const patch = useCallback((p: SocialPostT) => setT((c) => (c ? { ...c, post: c.post.id === p.id ? p : c.post, parents: c.parents.map((x) => (x.id === p.id ? p : x)) } : c)), []);
  if (missing) return <Empty title="Post not found">It may have been deleted, or it belongs to a private account you do not follow.</Empty>;
  if (!t) return <Loading />;
  return (
    <>
      {t.parents.map((p) => <PostCard key={p.id} post={p} onChange={patch} onDelete={() => {}} />)}
      <PostCard post={t.post} detail onChange={patch} onDelete={() => { toast.success('Post deleted'); nav('/feed'); }} />
      <Composer parentId={t.post.id} placeholder={`Reply to ${t.post.author.name}`} onPosted={(p) => setT({ ...t, post: { ...t.post, reply_count: t.post.reply_count + 1 }, replies: [...t.replies, p] })} />
      <h3 className="soc-h">Replies{t.post.reply_count > 0 ? ` (${t.post.reply_count})` : ''}</h3>
      {t.replies.length === 0 ? <p className="soc-empty">No replies yet. Start the conversation.</p> : t.replies.map((p) => (
        <ReplyNode key={p.id} post={p} depth={1} onChange={() => {}} onDelete={(rid) => setT({ ...t, post: { ...t.post, reply_count: Math.max(0, t.post.reply_count - 1) }, replies: t.replies.filter((x) => x.id !== rid) })} />
      ))}
    </>
  );
}

function ProfilePage({ handle }: { handle: string }) {
  const me = useMe();
  const toast = useToast();
  const [p, setP] = useState<SocialProfileT | null>(null);
  const [missing, setMissing] = useState(false);
  const [tab, setTab] = useState<'posts' | 'replies'>('posts');
  const [editBg, setEditBg] = useState(false);
  const s = usePosts((b) => socialApi.profilePosts(handle, tab, b), [handle, tab, p?.can_view]);
  useEffect(() => {
    setP(null);
    setMissing(false);
    socialApi.profile(handle).then(setP).catch(() => setMissing(true));
  }, [handle]);
  if (missing) return <Empty title="Person not found">Check the @handle. People appear after they open the Feed.</Empty>;
  if (!p) return <Loading />;
  const setRel = (r: SocialRel) => socialApi.profile(handle).then(setP).catch(() => setP({ ...p, relationship: r }));
  const toggleLock = async () => {
    try {
      await socialApi.updateMe({ is_private: !p.is_private });
      setP(await socialApi.profile(handle));
      toast.success(p.is_private ? 'Your account is now public' : 'Your account is now private');
    } catch (e) {
      toast.error(e);
    }
  };
  return (
    <>
      <header className="soc-profile">
        <ProfileBanner p={p} />
        {p.relationship === 'self' && <button type="button" className="soc-bg-btn" onClick={() => setEditBg(true)} aria-label="Change profile background"><Icon name="image" size={16} /> Change background</button>}
        {editBg && <BannerDialog p={p} onClose={() => setEditBg(false)} onSaved={setP} />}
        <div className="soc-prow">
          <span className="soc-pav"><Avatar name={p.name} src={p.avatar_url} id={p.id} size={88} /></span>
          <div className="soc-pact">
            {p.relationship !== 'self' && <FollowButton user={p} rel={p.relationship} onChange={(r) => void setRel(r)} />}
          </div>
        </div>
        <div className="soc-pmain">
          <h2>{p.name} {p.is_private && <Icon name="lock" size={16} />}</h2>
          <span className="muted">@{p.handle}{p.follows_you ? ' · Follows you' : ''}</span>
          {p.about && <p>{p.about}</p>}
          <dl className="soc-stats">
            {p.posts != null && <div><dt>Posts</dt><dd>{p.posts}</dd></div>}
            <div><dt>Followers</dt><dd>{p.followers}</dd></div>
            <div><dt>Following</dt><dd>{p.following}</dd></div>
          </dl>
        </div>
        {p.relationship === 'self' && (
          <label className="toggle-row soc-lock"><span><b>Private account</b><small>Only approved followers see your posts.</small></span>
            <input type="checkbox" role="switch" checked={p.is_private} onChange={() => void toggleLock()} /></label>
        )}
      </header>
      {!p.can_view ? (
        <div className="soc-private"><Icon name="lock" size={28} /><h3>This account is private</h3>
          <p>{p.relationship === 'requested' ? 'Your request is waiting for approval.' : 'Follow this account to see their posts. They will need to approve you.'}</p></div>
      ) : (
        <>
          <div className="tabs soc-tabs" role="tablist">
            <button role="tab" aria-selected={tab === 'posts'} className={tab === 'posts' ? 'on' : ''} onClick={() => setTab('posts')}>Posts</button>
            <button role="tab" aria-selected={tab === 'replies'} className={tab === 'replies' ? 'on' : ''} onClick={() => setTab('replies')}>Replies</button>
          </div>
          <PostList s={s} empty={p.id === me.id ? 'You have not posted yet.' : 'Nothing here yet.'} />
        </>
      )}
    </>
  );
}

export function SocialMain() {
  const params = useParams();
  const nav = useNavigate();
  const sub = params.id ? 'post' : params.handle ? 'profile' : 'feed';
  const [side, setSide] = useState(false); // phones: the profile / suggestions column opens as a dialog
  return (
    <div className="soc-main">
      <header className="soc-head">
        {sub !== 'feed' && <button className="icon-btn" aria-label="Back to feed" onClick={() => nav('/feed')}><Icon name="back" /></button>}
        <h2>{sub === 'post' ? 'Thread' : sub === 'profile' ? 'Profile' : 'Feed'}</h2>
        <button className="icon-btn soc-side-btn" aria-label="My profile and suggestions" onClick={() => setSide(true)}><Icon name="user" /></button>
      </header>
      {side && <Dialog title="My profile and people" onClose={() => setSide(false)} wide><SocialSide /></Dialog>}
      <div className="soc-scroll">
        {sub === 'post' ? <ThreadPage id={/^\d+$/.test(params.id!) ? Number(params.id) : params.id!} /> : sub === 'profile' ? <ProfilePage handle={params.handle!} /> : <Timeline />}
      </div>
    </div>
  );
}
