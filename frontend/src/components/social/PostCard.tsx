import { useCallback, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { socialApi } from '../../api/endpoints';
import type { SocialPerson, SocialPostT, SocialRel, SocialUser } from '../../api/types';
import { useToast } from '../../contexts/ToastContext';
import { useMe } from '../../contexts/AuthContext';
import { stillMentioned, type Mention } from '../../lib/mentions';
import { Avatar } from '../Avatar';
import { MentionBox } from '../MentionBox';
import { RichText } from '../RichText';
import { draftBody, draftEmpty, emptyDraft, PostMedia, PostPoll, PostTools, type Draft } from '../post/PostParts';
import { Icon } from '../Icon';

export function timeAgo(iso: string): string {
  const s = Math.max(1, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 604800) return `${Math.floor(s / 86400)}d`;
  return new Date(iso).toLocaleDateString([], { day: 'numeric', month: 'short' });
}

export function Who({ u, size = 40 }: { u: SocialUser; size?: number }) {
  const nav = useNavigate();
  return (
    <button type="button" className="soc-who" onClick={() => nav(`/feed/u/${u.handle}`)} aria-label={`Open ${u.name}'s profile`}>
      <Avatar name={u.name} src={u.avatar_url} id={u.id} size={size} />
    </button>
  );
}

export function FollowButton({ user, rel, onChange }: { user: SocialUser; rel: SocialRel; onChange: (r: SocialRel) => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  if (rel === 'self') return null;
  const click = async () => {
    setBusy(true);
    try {
      const r = rel === 'none' ? await socialApi.follow(user.id) : await socialApi.unfollow(user.id);
      onChange(r.relationship);
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };
  const label = rel === 'none' ? (user.is_private ? 'Request' : 'Follow') : rel === 'requested' ? 'Requested' : 'Following';
  return (
    <button type="button" className={`btn btn-sm ${rel === 'none' ? 'btn-primary' : ''}`} disabled={busy} onClick={() => void click()}
      aria-label={rel === 'none' ? `${label} ${user.name}` : rel === 'requested' ? `Cancel request to ${user.name}` : `Unfollow ${user.name}`}>{label}</button>
  );
}

export function PersonRow({ u, onChange, extra }: { u: SocialPerson; onChange: (r: SocialRel) => void; extra?: React.ReactNode }) {
  const nav = useNavigate();
  return (
    <li className="soc-person">
      <Who u={u} size={42} />
      <button type="button" className="soc-pinfo" onClick={() => nav(`/feed/u/${u.handle}`)}>
        <strong>{u.name} {u.is_private && <Icon name="lock" size={12} />}</strong>
        <span className="muted">@{u.handle}{u.reason ? ` · ${u.reason}` : ''}</span>
      </button>
      {extra ?? <FollowButton user={u} rel={u.relationship ?? 'none'} onChange={onChange} />}
    </li>
  );
}

export function PostSkeleton({ n = 3 }: { n?: number }) {
  return (
    <div className="soc-skel-list" aria-busy="true" aria-label="Loading posts">
      {Array.from({ length: n }, (_, i) => (
        <div className="soc-skel" key={i}><i className="sk-av" /><div><i className="sk-line w40" /><i className="sk-line" /><i className="sk-line w70" /></div></div>
      ))}
    </div>
  );
}

function CharRing({ left }: { left: number }) {
  const used = Math.min(500, 500 - left) / 500;
  const r = 9, c = 2 * Math.PI * r;
  return (
    <span className={`soc-ring${left < 40 ? ' warn' : ''}`} title={`${left} characters left`}>
      <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r={r} className="bg" /><circle cx="12" cy="12" r={r} className="fg" strokeDasharray={c} strokeDashoffset={c * (1 - used)} /></svg>
      {left < 40 && <small>{left}</small>}
      <span className="sr-only">{left} characters left</span>
    </span>
  );
}

export function PostCard({ post, onChange, onDelete, detail, onReply }: { post: SocialPostT; onChange: (p: SocialPostT) => void; onDelete: (id: number) => void; detail?: boolean; onReply?: () => void }) {
  const nav = useNavigate();
  const toast = useToast();
  const me = useMe();
  const like = async () => {
    const on = !post.liked;
    onChange({ ...post, liked: on, like_count: post.like_count + (on ? 1 : -1) });
    try {
      const r = await socialApi.like(post.id, on);
      onChange({ ...post, liked: r.liked, like_count: r.like_count });
    } catch (e) {
      onChange(post);
      toast.error(e);
    }
  };
  const share = async () => {
    try {
      const url = `${location.origin}/feed/post/${post.code ?? post.id}`;
      if (typeof navigator.share === 'function' && matchMedia('(pointer: coarse)').matches) {
        try { await navigator.share({ title: `${post.author.name} on MYYCHAT`, url }); return; } catch (e) { if ((e as Error).name === 'AbortError') return; }
      }
      await navigator.clipboard.writeText(url);
      toast.success('Link copied');
    } catch {
      toast.error(new Error('Could not copy the link'));
    }
  };
  const remove = async () => {
    if (!window.confirm('Delete this post? Replies to it are deleted too.')) return;
    try {
      await socialApi.remove(post.id);
      onDelete(post.id);
    } catch (e) {
      toast.error(e);
    }
  };
  return (
    <article className={`soc-post${detail ? ' detail' : ''}`} aria-label={`Post by ${post.author.name}`}>
      <Who u={post.author} />
      <div className="soc-body" onClick={(e) => { if (!detail && !(e.target as HTMLElement).closest('a,button,video,audio,input')) nav(`/feed/post/${post.id}`); }}>
        <header>
          <button type="button" className="soc-name" onClick={() => nav(`/feed/u/${post.author.handle}`)}>{post.author.name}</button>
          {post.author.is_private && <Icon name="lock" size={13} />}
          <span className="muted">@{post.author.handle}</span>
          <time className="muted soc-time" dateTime={post.created_at} title={new Date(post.created_at).toLocaleString()}>· {timeAgo(post.created_at)}</time>
        </header>
        {post.text && <RichText className="soc-text" text={post.text} people={post.mentions} meId={me.id} />}
        <PostMedia media={post.media} />
        {post.poll && <PostPoll poll={post.poll} onChange={(poll) => onChange({ ...post, poll })} />}
        {detail && <p className="soc-full muted">{new Date(post.created_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}{post.like_count + post.reply_count > 0 && <> · <b>{post.like_count}</b> like{post.like_count === 1 ? '' : 's'} · <b>{post.reply_count}</b> repl{post.reply_count === 1 ? 'y' : 'ies'}</>}</p>}
        <footer className="soc-actions">
          <button type="button" className={`soc-act${post.liked ? ' on' : ''}`} aria-pressed={post.liked} aria-label={post.liked ? 'Unlike' : 'Like'} onClick={() => void like()}>
            <Icon name="heart" size={17} filled={post.liked} /> <span>{post.like_count || ''}</span>
          </button>
          <button type="button" className="soc-act" aria-label="Reply" onClick={() => (onReply ? onReply() : nav(`/feed/post/${post.id}`))}>
            <Icon name="reply" size={17} /> <span>{post.reply_count || ''}</span>
          </button>
          <button type="button" className="soc-act" aria-label="Share post" onClick={() => void share()}><Icon name="link" size={17} /></button>
          {post.mine && <button type="button" className="soc-act danger" aria-label="Delete post" onClick={() => void remove()}><Icon name="trash" size={17} /></button>}
        </footer>
      </div>
    </article>
  );
}

export function Composer({ parentId, placeholder, onPosted, autoFocus }: { parentId?: number; placeholder: string; onPosted: (p: SocialPostT) => void; autoFocus?: boolean }) {
  const toast = useToast();
  const [text, setText] = useState('');
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [busy, setBusy] = useState(false);
  const picked = useRef(new Map<number, Mention>());
  const me = useMe();
  const left = 500 - text.length;
  const search = useCallback((q: string) => socialApi.mentionables(q), []);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (draftEmpty(text, draft) || busy) return;
    setBusy(true);
    try {
      const p = await socialApi.post(draftBody(text.trim(), draft, stillMentioned(text, picked.current.values())), parentId);
      setText('');
      setDraft(emptyDraft);
      picked.current.clear();
      onPosted(p);
    } catch (x) {
      toast.error(x);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className={`soc-composer${parentId ? ' reply' : ''}`} onSubmit={(e) => void submit(e)}>
      <Avatar name={me.name} src={me.avatar_url} id={me.id} size={40} />
      <div className="soc-cmain">
      <MentionBox value={text} onChange={setText} search={search} onPick={(m) => picked.current.set(m.id, m)} placeholder={placeholder} aria-label={placeholder} rows={2} maxLength={500} autoFocus={autoFocus} />
      <PostTools draft={draft} setDraft={setDraft} allowPoll={!parentId} />
      <div className="soc-composer-bar">
        <CharRing left={left} />
        <button className="btn btn-primary btn-sm" disabled={draftEmpty(text, draft) || busy}>{parentId ? 'Reply' : 'Post'}</button>
      </div>
      </div>
    </form>
  );
}
