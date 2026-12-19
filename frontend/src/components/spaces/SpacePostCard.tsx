import { useEffect, useRef, useState } from 'react';
import { postsApi } from '../../api/endpoints';
import { downloadIcs, fmtWhen, isAdminRole, proApi, trackView, type EventInfo, type ProPost, type ProPoll, type RsvpStatus, type SpaceX } from '../../api/spacesPro';
import { useToast } from '../../contexts/ToastContext';
import { fmtDateTime, fmtTime } from '../../lib/util';
import { Icon } from '../Icon';
import { PostMedia, PostPoll } from '../post/PostParts';
import { RichText } from '../RichText';
import { MenuButton, ReasonDialog, SIcon } from './bits';

const EMOJIS = ['👍', '❤️', '😂', '😮', '🙏', '🎉'];

/** A quiz poll: after you vote, the right answer and your result show. */
function QuizPoll({ poll, onChange }: { poll: ProPoll; onChange: (p: ProPoll) => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const voted = poll.my_votes.length > 0;
  const vote = async (i: number) => {
    if (poll.closed || voted || busy) return;
    setBusy(true);
    try {
      onChange(await postsApi.vote(poll.id, [i]) as ProPoll);
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };
  const total = poll.options.reduce((s, o) => s + o.votes, 0);
  const shown = poll.correct != null;
  return (
    <div className="pp sx-quiz" role="group" aria-label={`Quiz: ${poll.question}`}>
      <b className="pp-q">{poll.question}</b>
      <small className="muted">Quiz · {poll.voters} {poll.voters === 1 ? 'answer' : 'answers'}{poll.closed ? ' · closed' : ''}</small>
      {poll.options.map((o, i) => {
        const pct = total ? Math.round((o.votes / total) * 100) : 0;
        const mine = poll.my_votes.includes(i);
        const right = shown && poll.correct === i;
        const wrong = shown && mine && poll.correct !== i;
        return (
          <button key={i} type="button" className={`pp-opt${mine ? ' on' : ''}${right ? ' sx-right' : ''}${wrong ? ' sx-wrong' : ''}`} disabled={poll.closed || voted || busy} aria-pressed={mine} onClick={() => void vote(i)}>
            <i style={{ width: `${shown ? pct : 0}%` }} />
            <span>{right && <Icon name="check" size={14} />} {o.text}</span>
            <em>{shown && o.votes ? `${pct}%` : ''}</em>
          </button>
        );
      })}
      {shown && voted && <small className={poll.my_votes[0] === poll.correct ? 'sx-ok-text' : 'sx-bad-text'}>{poll.my_votes[0] === poll.correct ? 'Correct!' : 'Not quite. The right answer is marked.'}</small>}
    </div>
  );
}

function EventCard({ spaceId, postId, ev, isAdmin, archived, onChange }: { spaceId: number; postId: number; ev: EventInfo; isAdmin: boolean; archived: boolean; onChange: (e: EventInfo) => void }) {
  const toast = useToast();
  const [who, setWho] = useState<{ user_id: number; name: string; status: RsvpStatus }[] | null>(null);
  const set = async (s: RsvpStatus) => {
    try {
      onChange(await proApi.rsvp(spaceId, postId, ev.my_rsvp === s ? null : s));
      if (who) setWho(await proApi.attendees(spaceId, postId));
    } catch (e) {
      toast.error(e);
    }
  };
  const btn = (s: RsvpStatus, label: string) => (
    <button type="button" className={`btn btn-sm${ev.my_rsvp === s ? ' btn-primary' : ''}`} aria-pressed={ev.my_rsvp === s} disabled={archived} onClick={() => void set(s)}>{label}</button>
  );
  return (
    <div className="sx-event" role="group" aria-label={`Event: ${ev.title}`}>
      <div className="sx-event-head"><Icon name="calendar" size={18} /><b>{ev.title}</b></div>
      <div className="sx-event-when">{fmtWhen(ev.starts_at)}{ev.ends_at ? ` to ${fmtWhen(ev.ends_at)}` : ''}</div>
      {ev.place && <div className="muted">{ev.place}</div>}
      {ev.link && <a href={ev.link} target="_blank" rel="noopener noreferrer" className="sx-event-link">{ev.link}</a>}
      <div className="row wrap sx-rsvp" role="group" aria-label="Your answer">
        {btn('going', 'Going')}{btn('maybe', 'Maybe')}{btn('no', "Can't go")}
      </div>
      <div className="row wrap sx-event-foot">
        <small className="muted">{ev.going} going · {ev.maybe} maybe</small>
        <button type="button" className="link-btn" onClick={() => downloadIcs(ev, spaceId, postId)}>Add to calendar</button>
        {isAdmin && <button type="button" className="link-btn" onClick={() => void (who ? Promise.resolve(setWho(null)) : proApi.attendees(spaceId, postId).then(setWho).catch((e) => toast.error(e)))}>{who ? 'Hide who is coming' : 'Who is coming'}</button>}
      </div>
      {who && (
        <ul className="plain-list sx-who" aria-label="Who is coming">
          {who.length === 0 && <li className="muted">Nobody has answered yet.</li>}
          {who.map((w) => <li key={w.user_id}>{w.name} <span className="pill">{w.status === 'no' ? "can't go" : w.status}</span></li>)}
        </ul>
      )}
    </div>
  );
}

export interface PostCardProps {
  space: SpaceX; post: ProPost; meId: number; topicName?: string; showViews?: boolean;
  editing: { id: number; text: string } | null; setEditing: (e: { id: number; text: string } | null) => void; saveEdit: () => void;
  onChange: (p: ProPost) => void; onReact: (p: ProPost, emoji: string) => void; onDelete: (p: ProPost) => void; onPin: (p: ProPost) => void;
  commentsOpen: boolean; toggleComments: () => void; scheduled?: ReactNodeLike;
}
type ReactNodeLike = import('react').ReactNode;

export function SpacePostCard(props: PostCardProps) {
  const { space, post: p, meId, editing, setEditing, saveEdit, onChange, onReact, onDelete, onPin, commentsOpen, toggleComments } = props;
  const toast = useToast();
  const ref = useRef<HTMLElement>(null);
  const [report, setReport] = useState(false);
  const isAdmin = isAdminRole(space.my_role);
  const canEdit = isAdmin || (space.my_role === 'editor' && p.mine);
  const canDelete = space.can_moderate || canEdit || p.mine;

  useEffect(() => {
    const el = ref.current;
    if (!el || p.status !== 'published' || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((es) => {
      if (es.some((e) => e.isIntersecting)) { trackView(space.id, p.id); io.disconnect(); }
    }, { threshold: 0.5 });
    io.observe(el);
    return () => io.disconnect();
  }, [space.id, p.id, p.status]);

  const copy = () => {
    const url = `${location.origin}${space.kind === 'channel' && space.is_public ? `/c/${space.id}?post=${p.code ?? p.id}` : `/spaces/${space.id}?post=${p.code ?? p.id}`}`;
    void navigator.clipboard.writeText(url).then(() => toast.success('Link copied')).catch(() => toast.error('Could not copy'));
  };
  const toggleSave = async () => {
    try {
      await proApi.save(space.id, p.id, !p.saved);
      onChange({ ...p, saved: !p.saved });
    } catch (e) {
      toast.error(e);
    }
  };

  return (
    <article ref={ref} className="space-post" data-post={p.id} data-code={p.code}>
      <div className="post-meta">
        {p.author && <b>{p.author}</b>}<time title={fmtDateTime(p.created_at)}>{fmtTime(p.created_at)}</time>
        {p.edited_at && <em>edited</em>}{p.pinned && <Icon name="pin" size={12} />}
        {props.topicName && <span className="chip sx-topic-chip">{props.topicName}</span>}
        {p.status === 'scheduled' && p.publish_at && <span className="pill warn">Scheduled {fmtWhen(p.publish_at)}</span>}
        {p.status === 'draft' && <span className="pill">Draft</span>}
        {isAdmin && p.status === 'published' && typeof p.views === 'number' && <span className="sx-views" title="Views">{p.views} views</span>}
      </div>
      {editing?.id === p.id ? (
        <div className="stack">
          <textarea value={editing.text} onChange={(e) => setEditing({ id: p.id, text: e.target.value })} rows={4} maxLength={4000} aria-label="Edit post" autoFocus />
          <div className="row"><button className="btn btn-sm btn-primary" onClick={saveEdit}>Save</button><button className="btn btn-sm" onClick={() => setEditing(null)}>Cancel</button></div>
        </div>
      ) : (
        <>
          {p.text && <RichText className="post-text" text={p.text} people={p.mentions} meId={meId} />}
          {p.event && <EventCard spaceId={space.id} postId={p.id} ev={p.event} isAdmin={isAdmin} archived={space.archived} onChange={(event) => onChange({ ...p, event })} />}
          <PostMedia media={p.media} />
          {p.poll && (p.poll.quiz
            ? <QuizPoll poll={p.poll} onChange={(poll) => onChange({ ...p, poll })} />
            : <PostPoll poll={p.poll} onChange={(poll) => onChange({ ...p, poll })} />)}
        </>
      )}
      {props.scheduled}
      {p.status === 'published' && (
        <div className="post-bar">
          <div className="reacts" role="group" aria-label="Reactions">
            {EMOJIS.map((e) => (
              <button key={e} type="button" className={`react${p.my_reaction === e ? ' mine' : ''}`} aria-pressed={p.my_reaction === e} aria-label={`React ${e}`} onClick={() => onReact(p, e)}>
                {e}{p.reactions[e] ? <i>{p.reactions[e]}</i> : null}
              </button>
            ))}
          </div>
          {space.kind === 'community' && (space.comments_on || p.comments > 0) && (
            <button type="button" className="link-btn" onClick={toggleComments}>{p.comments} comment{p.comments === 1 ? '' : 's'}</button>
          )}
          <button type="button" className={`icon-btn sm sx-save${p.saved ? ' on' : ''}`} aria-label={p.saved ? 'Unsave post' : 'Save post'} aria-pressed={p.saved} title={p.saved ? 'Saved' : 'Save for later'} onClick={() => void toggleSave()}><SIcon name="bookmark" size={16} filled={p.saved} /></button>
          <MenuButton label="More actions" className="icon-btn sm" icon={<Icon name="more" size={16} />}>
            {(close) => (
              <>
                <button type="button" role="menuitem" onClick={() => { close(); copy(); }}><Icon name="link" size={16} /> Copy link</button>
                {space.kind === 'channel' && space.is_public && (
                  <button type="button" role="menuitem" onClick={() => { close(); void proApi.share(space.id, p.id).then(() => toast.success('Shared to your feed')).catch((e) => toast.error(e)); }}><SIcon name="share" size={16} /> Share to feed</button>
                )}
                {!p.mine && <button type="button" role="menuitem" onClick={() => { close(); setReport(true); }}><SIcon name="flag" size={16} /> Report</button>}
              </>
            )}
          </MenuButton>
          {(canEdit || canDelete) && (
            <span className="post-admin">
              {canEdit && <button type="button" className="link-btn" onClick={() => setEditing({ id: p.id, text: p.text })}>Edit</button>}
              {isAdmin && <button type="button" className="link-btn" onClick={() => onPin(p)}>{p.pinned ? 'Unpin' : 'Pin'}</button>}
              {canDelete && <button type="button" className="link-btn" onClick={() => onDelete(p)}>Delete</button>}
            </span>
          )}
        </div>
      )}
      {report && <ReasonDialog title="Report this post" label="What is wrong with it?" cta="Send report" onSubmit={async (reason) => { try { await proApi.reportPost(space.id, p.id, reason); toast.success('Thanks, the moderators will look at it'); } catch (e) { toast.error(e); throw e; } }} onClose={() => setReport(false)} />}
    </article>
  );
}
