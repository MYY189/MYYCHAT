import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { spacesApi } from '../../api/endpoints';
import { asPro, isAdminRole, proApi, type LibraryItem, type NotifyLevel, type ProPost } from '../../api/spacesPro';
import type { Mentionable, SpaceComment } from '../../api/types';
import { stillMentioned, type Mention } from '../../lib/mentions';
import { MentionBox } from '../MentionBox';
import { RichText } from '../RichText';
import { draftBody, draftEmpty, emptyDraft, PostMedia, PostTools, type Draft } from '../post/PostParts';
import { errMessage } from '../../api/client';
import { useMe } from '../../contexts/AuthContext';
import { useRealtime } from '../../contexts/RealtimeContext';
import { useSpaces } from '../../contexts/SpacesContext';
import { useToast } from '../../contexts/ToastContext';
import { Avatar } from '../Avatar';
import { Icon } from '../Icon';
import { Loading } from '../Feedback';
import { SpaceAdmin } from './SpaceAdmin';
import { ModerationSheet } from './Moderation';
import { SpacePostCard } from './SpacePostCard';
import { ScheduleDialog, SpaceComposer } from './SpaceComposer';
import { CategoryChip, MenuButton, ReasonDialog, roleText, SIcon, Tabs, VerifiedBadge } from './bits';
import { fmtTime, fmtBytes, lsGet, lsSet } from '../../lib/util';

type Tab = 'posts' | 'events' | 'gallery' | 'files' | 'saved' | 'mentions' | 'scheduled' | 'drafts';
const NOTIFY_LABEL: Record<NotifyLevel, string> = { all: 'All posts', mentions: 'Mentions and replies only', none: 'Nothing' };

export function SpaceView({ id }: { id: number }) {
  const me = useMe();
  const nav = useNavigate();
  const toast = useToast();
  const rt = useRealtime();
  const sp = useSpaces();
  const space = asPro(sp.byId(id));
  const [posts, setPosts] = useState<ProPost[]>([]);
  const [pinned, setPinned] = useState<ProPost | null>(null);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<Tab>('posts');
  const [topic, setTopic] = useState<number | null>(null);
  const [q, setQ] = useState('');
  const [qLive, setQLive] = useState('');
  const [lib, setLib] = useState<LibraryItem[]>([]);
  const [tags, setTags] = useState<Mentionable[]>([]);
  const [editing, setEditing] = useState<{ id: number; text: string } | null>(null);
  const [admin, setAdmin] = useState(false);
  const [mod, setMod] = useState(false);
  const [openComments, setOpenComments] = useState<number | null>(null);
  const [resched, setResched] = useState<ProPost | null>(null);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [hideWelcome, setHideWelcome] = useState(() => lsGet(`myy.space.welcome.${id}`) === '1');
  const end = useRef<HTMLDivElement>(null);
  const isAdmin = !!space && isAdminRole(space.my_role);
  const canWrite = !!space?.can_write;
  const memberTopics = !!space && space.kind === 'community' && space.topics.some((t) => t.members_can_post && !t.announce_only);
  const showComposer = !!space && (canWrite || memberTopics);

  useEffect(() => { const t = window.setTimeout(() => setQ(qLive), 300); return () => window.clearTimeout(t); }, [qLive]);

  const load = useCallback(async () => {
    try {
      if (tab === 'gallery' || tab === 'files') {
        setLib(await proApi.library(id, tab));
        setPosts([]);
        setPinned(null);
        setMore(false);
        return;
      }
      const r = await proApi.posts(id, {
        topic: tab === 'posts' || tab === 'events' ? topic ?? undefined : undefined,
        q: tab === 'scheduled' || tab === 'drafts' || tab === 'mentions' ? undefined : q,
        type: tab === 'events' ? 'event' : undefined,
        saved: tab === 'saved', mentions: tab === 'mentions',
        status: tab === 'scheduled' ? 'scheduled' : tab === 'drafts' ? 'draft' : undefined,
      });
      setPosts(r.posts);
      setPinned(tab === 'posts' && !topic ? r.pinned : null);
      setMore(r.has_more);
      if (tab === 'posts') void spacesApi.read(id).then(() => sp.reload());
    } catch (e) {
      toast.error(e);
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, tab, topic, q]);
  useEffect(() => {
    setLoading(true);
    setPosts([]);
    setOpenComments(null);
    void load();
  }, [load]);
  useEffect(() => { setTab('posts'); setTopic(null); setQLive(''); setQ(''); }, [id]);

  useEffect(
    () =>
      rt.subscribe((f) => {
        switch (f.type) {
          case 'space.post': {
            if (f.post.space_id !== id) return;
            const p = { event: null, saved: false, mine: false, topic_id: null, status: 'published', publish_at: null, ...f.post } as unknown as ProPost;
            if (tab === 'posts' && !q && (topic === null || p.topic_id === topic)) setPosts((x) => (x.some((y) => y.id === p.id) ? x : [...x, p]));
            void spacesApi.read(id).then(() => sp.reload());
            window.setTimeout(() => void load(), 400); // fills in topic, event and saved state
            break;
          }
          case 'space.post.updated':
            if (f.post.space_id !== id) return;
            void load();
            break;
          case 'space.post.deleted':
            if (f.space_id !== id) return;
            setPosts((p) => p.filter((x) => x.id !== f.post_id));
            setPinned((p) => (p?.id === f.post_id ? null : p));
            break;
          case 'space.reaction':
            if (f.space_id !== id) return;
            setPosts((p) => p.map((x) => (x.id === f.post_id ? { ...x, reactions: f.reactions } : x)));
            break;
          case 'space.comment':
            if (f.space_id !== id) return;
            setPosts((p) => p.map((x) => (x.id === f.comment.post_id ? { ...x, comments: x.comments + 1 } : x)));
            break;
          case 'space.comment.deleted':
            if (f.space_id !== id) return;
            setPosts((p) => p.map((x) => (x.id === f.post_id ? { ...x, comments: Math.max(0, x.comments - 1) } : x)));
            break;
          case 'space.removed':
            if (f.space_id === id) nav('/spaces');
            break;
          default:
            break;
        }
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rt, id, load, tab, topic, q],
  );

  const jumped = useRef(false);
  useEffect(() => {
    const want = new URLSearchParams(location.search).get('post');
    if (want && !loading && !jumped.current && posts.length) {
      const el = document.querySelector(`[data-post="${CSS.escape(want)}"],[data-code="${CSS.escape(want.toUpperCase())}"]`);
      if (el) { jumped.current = true; el.scrollIntoView({ block: 'center' }); return; }
    }
    if (tab === 'posts') end.current?.scrollIntoView({ block: 'end' });
  }, [posts.length, loading, tab]);

  useEffect(() => {
    if (isAdmin) void spacesApi.mentionables(id).then(setTags).catch(() => setTags([]));
  }, [id, isAdmin]);

  if (!space) return loading ? <Loading label="Opening" /> : <div className="welcome"><p className="muted">This community or channel is not available.</p></div>;

  const patchLocal = (p: ProPost) => setPosts((all) => all.map((x) => (x.id === p.id ? p : x)));
  const react = async (p: ProPost, emoji: string) => {
    const next = p.my_reaction === emoji ? null : emoji;
    try {
      const r = await spacesApi.react(id, p.id, next);
      setPosts((all) => all.map((x) => (x.id === p.id ? { ...x, reactions: r.reactions, my_reaction: r.my_reaction } : x)));
    } catch (x) {
      toast.error(x);
    }
  };
  const saveEdit = async () => {
    if (!editing || !editing.text.trim()) return;
    try {
      const p = await proApi.patchPost(id, editing.id, { text: editing.text });
      setPosts((all) => all.map((x) => (x.id === p.id ? { ...x, text: p.text, edited_at: p.edited_at } : x)));
      setEditing(null);
    } catch (x) {
      toast.error(x);
    }
  };
  const del = (p: ProPost) => void spacesApi.deletePost(id, p.id).then(() => setPosts((all) => all.filter((x) => x.id !== p.id))).catch((x) => toast.error(x));
  const pin = (p: ProPost) => void proApi.patchPost(id, p.id, { pinned: !p.pinned }).then(() => load()).catch((x) => toast.error(x));
  const publishNow = (p: ProPost) => void proApi.patchPost(id, p.id, { publish: true }).then(() => { setPosts((all) => all.filter((x) => x.id !== p.id)); toast.success('Published'); }).catch((x) => toast.error(x));
  const topicName = (p: ProPost) => (p.topic_id ? space.topics.find((t) => t.id === p.topic_id)?.name : undefined);

  const tabs: { id: Tab; label: string }[] = [
    { id: 'posts', label: 'Posts' }, { id: 'events', label: 'Events' }, { id: 'gallery', label: 'Gallery' }, { id: 'files', label: 'Files' },
    { id: 'saved', label: 'Saved' }, { id: 'mentions', label: 'Mentions of me' },
    ...(canWrite ? [{ id: 'scheduled' as const, label: 'Scheduled' }, { id: 'drafts' as const, label: 'Drafts' }] : []),
  ];
  const staffBadge = (space.pending_requests ?? 0) + (space.open_reports ?? 0);
  const showWelcome = !!space.welcome && !hideWelcome;
  const needRules = !!space.rules && !space.rules_accepted;
  const canComment = space.comments_on && !space.archived && !space.muted_until && (!space.rules || space.rules_accepted || space.can_write);
  const commentNote = !space.comments_on ? 'Comments are turned off.' : space.archived ? 'This community is archived.' : space.muted_until ? 'You are muted here for now.' : 'Accept the rules to comment.';

  return (
    <section className="space-view" aria-label={space.name}>
      <header className="chat-head sx-head">
        <button className="icon-btn only-mobile" aria-label="Back" onClick={() => nav('/spaces')}><Icon name="back" /></button>
        <Avatar name={space.name} src={space.avatar_url} id={space.id} size={40} />
        <div className="grow sx-title">
          <strong>{space.name}</strong>{space.verified && <VerifiedBadge />}
          <small className="muted block">{space.kind === 'channel' ? 'Channel' : 'Community'} · {space.member_count} {space.kind === 'channel' ? 'followers' : 'members'}{space.my_role !== 'member' ? ` · you are ${roleText(space.my_role)}` : ''} <CategoryChip category={space.category} /></small>
        </div>
        <MenuButton label="Notify settings" icon={<SIcon name="bell" />}>
          {(close) => (
            <>
              <div className="sx-pop-title muted">Notify me about</div>
              {(['all', 'mentions', 'none'] as const).map((l) => (
                <button key={l} type="button" role="menuitemradio" aria-checked={space.notify === l} onClick={() => { close(); void proApi.setNotify(id, l).then(() => sp.reload()).then(() => toast.success('Saved')).catch((x) => toast.error(x)); }}>
                  {space.notify === l ? <Icon name="check" size={16} /> : <span className="sx-gap" />} {NOTIFY_LABEL[l]}
                </button>
              ))}
            </>
          )}
        </MenuButton>
        {space.can_moderate && (
          <button className="icon-btn" aria-label="Moderation" title="Moderation" onClick={() => setMod(true)}><SIcon name="shield" />{staffBadge > 0 && <b className="badge" aria-label={`${staffBadge} waiting`}>{staffBadge > 99 ? '99+' : staffBadge}</b>}</button>
        )}
        <button className="icon-btn" aria-label={isAdmin ? 'Manage' : 'Info'} title={isAdmin ? 'Manage' : 'Info'} onClick={() => setAdmin(true)}><Icon name={isAdmin ? 'settings' : 'info'} /></button>
      </header>

      {space.archived && <div className="sx-banner sx-archived" role="status"><Icon name="archive" size={16} /> This {space.kind} is archived. It is read-only.</div>}
      {space.muted_until && <div className="sx-banner warn" role="status">You are muted here until {new Date(space.muted_until).toLocaleString()}.</div>}
      {showWelcome && (
        <div className="sx-banner" role="note"><div className="grow"><b>Welcome</b><p>{space.welcome}</p></div>
          <button type="button" className="icon-btn sm" aria-label="Dismiss welcome" onClick={() => { setHideWelcome(true); lsSet(`myy.space.welcome.${id}`, '1'); }}><Icon name="close" size={14} /></button></div>
      )}
      {space.rules && (needRules ? (
        <div className="sx-banner sx-rules" role="note"><div className="grow"><b>Rules</b><p>{space.rules}</p><small className="muted">You need to accept the rules before you can comment or post.</small></div>
          <button type="button" className="btn btn-sm btn-primary" onClick={() => void proApi.acceptRules(id).then(() => sp.reload()).catch((x) => toast.error(x))}>Accept rules</button></div>
      ) : (
        <div className="sx-rules-line"><button type="button" className="link-btn" aria-expanded={rulesOpen} onClick={() => setRulesOpen((o) => !o)}>{rulesOpen ? 'Hide rules' : 'Show rules'}</button>{rulesOpen && <p>{space.rules}</p>}</div>
      ))}

      {space.banner_url && <div className="sx-cover"><img src={space.banner_url} alt="" /></div>}

      <div className="enc-note" role="note">
        <Icon name="lock" size={14} /> {space.kind === 'channel' ? 'Only admins post here. Followers are hidden from everyone except admins.' : 'Only admins post announcements. Other members are hidden from you, only admins see who is in.'} Posts are not end-to-end encrypted.
      </div>

      <div className="sx-toolbar">
        <Tabs tabs={tabs} value={tab} onChange={(t) => { setTab(t); setEditing(null); }} label="Show" />
        {tab !== 'gallery' && tab !== 'files' && tab !== 'scheduled' && tab !== 'drafts' && tab !== 'mentions' && (
          <input type="search" className="sx-search" value={qLive} onChange={(e) => setQLive(e.target.value)} placeholder="Search" aria-label="Search posts" />
        )}
      </div>
      {(tab === 'posts' || tab === 'events') && space.topics.length > 0 && (
        <div className="sx-topics" role="group" aria-label="Topics">
          <button type="button" className={`chip-btn${topic === null ? ' on' : ''}`} aria-pressed={topic === null} onClick={() => setTopic(null)}>All</button>
          {space.topics.map((t) => <button key={t.id} type="button" className={`chip-btn${topic === t.id ? ' on' : ''}`} aria-pressed={topic === t.id} onClick={() => setTopic(t.id)}>{t.name}</button>)}
        </div>
      )}
      {pinned && <div className="pinned-bar"><Icon name="pin" size={14} /> <span className="ellipsis">{pinned.text}</span></div>}

      <div className="space-feed" aria-live="polite">
        {tab === 'gallery' && (
          loading ? <Loading label="Loading" /> : lib.length === 0 ? <p className="hint center-text">No photos or videos yet.</p> : (
            <ul className="sx-gallery" aria-label="Gallery">
              {lib.map((m) => (
                <li key={`${m.post_id}-${m.id}`}>{m.kind === 'video' ? <video src={m.url} controls preload="metadata" playsInline aria-label={`Video ${m.name}`} /> : <a href={m.url} target="_blank" rel="noopener noreferrer" aria-label={`Open photo ${m.name}`}><img src={m.url} alt={m.name} loading="lazy" /></a>}</li>
              ))}
            </ul>
          )
        )}
        {tab === 'files' && (
          loading ? <Loading label="Loading" /> : lib.length === 0 ? <p className="hint center-text">No files yet.</p> : (
            <ul className="plain-list sx-files" aria-label="Files">
              {lib.map((m) => (
                <li key={`${m.post_id}-${m.id}`}><a className="pm-file" href={m.url} download={m.name} target="_blank" rel="noopener noreferrer" aria-label={`Download ${m.name}`}><Icon name="doc" size={22} /><span><b>{m.name}</b><small>{fmtBytes(m.size)} · {fmtTime(m.created_at)}</small></span><Icon name="download" size={18} /></a></li>
              ))}
            </ul>
          )
        )}
        {tab !== 'gallery' && tab !== 'files' && (
          <>
            {more && <button className="btn btn-sm center" onClick={async () => {
              const r = await proApi.posts(id, { before: posts[0]?.id, topic: topic ?? undefined, q, type: tab === 'events' ? 'event' : undefined, saved: tab === 'saved', mentions: tab === 'mentions' });
              setPosts((p) => [...r.posts, ...p]);
              setMore(r.has_more);
            }}>Load earlier posts</button>}
            {loading && <Loading label="Loading posts" />}
            {!loading && posts.length === 0 && <p className="hint center-text">{tab === 'posts' && !q ? (showComposer ? 'Write the first post below.' : 'No posts yet.') : tab === 'saved' ? 'Nothing saved yet. Use the bookmark on a post.' : tab === 'mentions' ? 'Nobody has tagged you yet.' : tab === 'scheduled' ? 'No scheduled posts.' : tab === 'drafts' ? 'No drafts.' : 'Nothing found.'}</p>}
            {posts.map((p) => (
              <div key={p.id} className="sx-post-wrap">
                <SpacePostCard space={space} post={p} meId={me.id} topicName={topicName(p)} editing={editing} setEditing={setEditing} saveEdit={() => void saveEdit()}
                  onChange={patchLocal} onReact={(x, e) => void react(x, e)} onDelete={del} onPin={pin} commentsOpen={openComments === p.id} toggleComments={() => setOpenComments(openComments === p.id ? null : p.id)}
                  scheduled={p.status !== 'published' && (
                    <div className="row wrap sx-sched-actions">
                      <button type="button" className="btn btn-sm btn-primary" onClick={() => publishNow(p)}>Publish now</button>
                      <button type="button" className="btn btn-sm" onClick={() => setResched(p)}>{p.status === 'draft' ? 'Schedule' : 'Reschedule'}</button>
                      <button type="button" className="btn btn-sm btn-danger" onClick={() => del(p)}>Delete</button>
                    </div>
                  )} />
                {openComments === p.id && <Comments spaceId={id} postId={p.id} canWrite={canComment} note={commentNote} isStaff={space.can_moderate} meId={me.id} />}
              </div>
            ))}
            <div ref={end} />
          </>
        )}
      </div>

      {showComposer ? <SpaceComposer space={space} tags={tags} defaultTopic={topic ?? undefined} onCreated={(p) => {
        if (p.status === 'published') { if (tab === 'posts') setPosts((x) => (x.some((y) => y.id === p.id) ? x : [...x, p])); } else if (tab === 'scheduled' || tab === 'drafts') void load();
      }} />
        : <p className="readonly-bar">{space.archived ? `This ${space.kind} is archived.` : 'Only admins can post here.'}</p>}
      {admin && <SpaceAdmin space={space} onClose={() => setAdmin(false)} />}
      {mod && <ModerationSheet space={space} onClose={() => setMod(false)} />}
      {resched && <ScheduleDialog onPick={(at) => void proApi.patchPost(id, resched.id, { publish_at: at }).then(() => { toast.success('Scheduled'); void load(); }).catch((x) => toast.error(x))} onClose={() => setResched(null)} />}
    </section>
  );
}

function Comments({ spaceId, postId, canWrite, note, isStaff, meId }: { spaceId: number; postId: number; canWrite: boolean; note: string; isStaff: boolean; meId: number }) {
  const rt = useRealtime();
  const toast = useToast();
  const [rows, setRows] = useState<SpaceComment[] | null>(null);
  const [text, setText] = useState('');
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [tags, setTags] = useState<Mentionable[]>([]);
  const [report, setReport] = useState<SpaceComment | null>(null);
  const picked = useRef(new Map<number, Mention>());
  useEffect(() => { if (canWrite) void spacesApi.mentionables(spaceId, postId).then(setTags).catch(() => setTags([])); }, [spaceId, postId, canWrite, rows?.length]);
  useEffect(() => {
    void spacesApi.comments(spaceId, postId).then(setRows).catch((e) => toast.error(errMessage(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spaceId, postId]);
  useEffect(
    () =>
      rt.subscribe((f) => {
        if (f.type === 'space.comment' && f.comment.post_id === postId) setRows((r) => (r && !r.some((x) => x.id === f.comment.id) ? [...r, f.comment] : r));
        if (f.type === 'space.comment.deleted' && f.post_id === postId) setRows((r) => r && r.filter((x) => x.id !== f.comment_id));
      }),
    [rt, postId],
  );
  const add = async (e: FormEvent) => {
    e.preventDefault();
    const t = text.trim();
    if (draftEmpty(t, draft)) return;
    const body = draftBody(t, draft, stillMentioned(t, picked.current.values()));
    const keep = draft;
    setText('');
    setDraft(emptyDraft);
    try {
      const c = await spacesApi.comment(spaceId, postId, body);
      picked.current.clear();
      setRows((r) => (r && !r.some((x) => x.id === c.id) ? [...r, c] : r));
    } catch (x) {
      setText(t);
      setDraft(keep);
      toast.error(x);
    }
  };
  return (
    <div className="comments">
      {!rows ? <p className="hint">Loading…</p> : rows.map((c) => (
        <div key={c.id} className="comment">
          <b>{c.user_id === meId ? 'You' : c.name}</b> <time>{fmtTime(c.created_at)}</time>
          {c.text && <RichText text={c.text} people={c.mentions} meId={meId} />}
          <PostMedia media={c.media} />
          {(c.user_id === meId || isStaff) && <button type="button" className="link-btn" aria-label={`Remove comment by ${c.name}`} onClick={() => void spacesApi.deleteComment(spaceId, c.id).catch((x) => toast.error(x))}>Remove</button>}
          {c.user_id !== meId && <button type="button" className="link-btn sx-gap-l" aria-label={`Report reply by ${c.name}`} onClick={() => setReport(c)}>Report</button>}
        </div>
      ))}
      {canWrite ? (
        <div className="post-compose">
          <PostTools draft={draft} setDraft={setDraft} allowPoll={false} maxFiles={1} />
          <form className="chat-form" onSubmit={(e) => void add(e)}>
            <MentionBox as="input" value={text} onChange={setText} candidates={tags} onPick={(m) => picked.current.set(m.id, m)} placeholder="Write a comment" aria-label="Write a comment" maxLength={1000} />
            <button className="icon-btn primary" aria-label="Send comment" disabled={draftEmpty(text, draft)}><Icon name="send" /></button>
          </form>
        </div>
      ) : <p className="hint">{note}</p>}
      <p className="hint">Your name is shown with your comment. Your phone number and email are not.</p>
      {report && <ReasonDialog title="Report this reply" label="What is wrong with it?" cta="Send report" onSubmit={async (reason) => { try { await proApi.reportComment(spaceId, report.id, reason); toast.success('Thanks, the moderators will look at it'); } catch (e) { toast.error(e); throw e; } }} onClose={() => setReport(null)} />}
    </div>
  );
}
