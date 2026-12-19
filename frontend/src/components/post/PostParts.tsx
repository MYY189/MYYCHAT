import { useRef, useState } from 'react';
import { postsApi } from '../../api/endpoints';
import type { PostBody, PostMediaT, PostPollT } from '../../api/types';
import { useToast } from '../../contexts/ToastContext';
import { Icon } from '../Icon';
import { PollDialog, type PollDraft } from '../chat/AttachDialogs';

const fmtSize = (n: number) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/** Shows the photos, videos, audio and documents attached to a post. */
export function PostMedia({ media }: { media: PostMediaT[] }) {
  if (!media || media.length === 0) return null;
  const visual = media.filter((m) => m.kind === 'image' || m.kind === 'video');
  const rest = media.filter((m) => m.kind === 'audio' || m.kind === 'file');
  return (
    <div className="pm" onClick={(e) => e.stopPropagation()}>
      {visual.length > 0 && (
        <div className={`pm-grid n${Math.min(visual.length, 4)}`}>
          {visual.map((m) => m.kind === 'image'
            ? <a key={m.id} href={m.url} target="_blank" rel="noopener noreferrer" aria-label={`Open photo ${m.name}`}><img src={m.url} alt={m.name} loading="lazy" /></a>
            : <video key={m.id} src={m.url} controls preload="metadata" playsInline aria-label={`Video ${m.name}`} />)}
        </div>
      )}
      {rest.map((m) => m.kind === 'audio'
        ? <audio key={m.id} src={m.url} controls preload="none" aria-label={`Audio ${m.name}`} />
        : (
          <a key={m.id} className="pm-file" href={m.url} download={m.name} target="_blank" rel="noopener noreferrer" aria-label={`Download ${m.name}`}>
            <Icon name="doc" size={22} /><span><b>{m.name}</b><small>{fmtSize(m.size)}</small></span><Icon name="download" size={18} />
          </a>
        ))}
    </div>
  );
}

/** A poll on a post. Counts only; nobody sees who voted. */
export function PostPoll({ poll, onChange }: { poll: PostPollT; onChange: (p: PostPollT) => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const total = poll.options.reduce((s, o) => s + o.votes, 0);
  const vote = async (i: number) => {
    if (poll.closed || busy) return;
    const mine = poll.my_votes.includes(i);
    const next = poll.multiple ? (mine ? poll.my_votes.filter((x) => x !== i) : [...poll.my_votes, i]) : mine ? [] : [i];
    setBusy(true);
    try {
      onChange(await postsApi.vote(poll.id, next));
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="pp" onClick={(e) => e.stopPropagation()} role="group" aria-label={`Poll: ${poll.question}`}>
      <b className="pp-q">{poll.question}</b>
      <small className="muted">{poll.closed ? 'Poll closed' : poll.multiple ? 'Choose any' : 'Choose one'} · {poll.voters} {poll.voters === 1 ? 'vote' : 'votes'}</small>
      {poll.options.map((o, i) => {
        const pct = total ? Math.round((o.votes / total) * 100) : 0;
        const on = poll.my_votes.includes(i);
        return (
          <button key={i} type="button" className={`pp-opt${on ? ' on' : ''}`} disabled={poll.closed || busy} aria-pressed={on} onClick={() => void vote(i)}>
            <i style={{ width: `${pct}%` }} />
            <span>{on && <Icon name="check" size={14} />} {o.text}</span>
            <em>{o.votes ? `${pct}%` : ''}</em>
          </button>
        );
      })}
    </div>
  );
}

export interface Draft { media: PostMediaT[]; poll: PollDraft | null }
export const emptyDraft: Draft = { media: [], poll: null };

/** Attach buttons (photo or video, document, poll) plus the preview of what is attached. Used by every post box. */
export function PostTools({ draft, setDraft, allowPoll = true, maxFiles = 6 }: { draft: Draft; setDraft: (d: Draft) => void; allowPoll?: boolean; maxFiles?: number }) {
  const toast = useToast();
  const photo = useRef<HTMLInputElement>(null);
  const doc = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [pollOpen, setPollOpen] = useState(false);
  const room = maxFiles - draft.media.length;

  const add = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const list = [...files].slice(0, room);
    if (files.length > room) toast.warning(`Only ${maxFiles} files fit in one post.`);
    setBusy(true);
    const got: PostMediaT[] = [];
    try {
      for (const f of list) got.push(await postsApi.upload(f));
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
      if (got.length) setDraft({ ...draft, media: [...draft.media, ...got] });
    }
  };

  return (
    <div className="pt">
      <input ref={photo} type="file" hidden multiple accept="image/jpeg,image/png,image/gif,image/webp,video/mp4,video/webm,video/quicktime" aria-label="Choose photos or videos" onChange={(e) => { void add(e.target.files); e.target.value = ''; }} />
      <input ref={doc} type="file" hidden multiple accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip,.mp3,.m4a,.wav,.ogg" aria-label="Choose documents" onChange={(e) => { void add(e.target.files); e.target.value = ''; }} />
      {(draft.media.length > 0 || draft.poll) && (
        <ul className="pt-list" aria-label="Attached">
          {draft.media.map((m) => (
            <li key={m.id}>
              {m.kind === 'image' ? <img src={m.url} alt="" /> : <Icon name={m.kind === 'video' ? 'video' : 'file'} size={18} />}
              <span className="ellipsis">{m.name}</span>
              <button type="button" className="icon-btn" aria-label={`Remove ${m.name}`} onClick={() => setDraft({ ...draft, media: draft.media.filter((x) => x.id !== m.id) })}><Icon name="close" size={14} /></button>
            </li>
          ))}
          {draft.poll && (
            <li><Icon name="pollBars" size={18} /><span className="ellipsis">Poll: {draft.poll.question}</span>
              <button type="button" className="icon-btn" aria-label="Remove poll" onClick={() => setDraft({ ...draft, poll: null })}><Icon name="close" size={14} /></button></li>
          )}
        </ul>
      )}
      <div className="pt-bar">
        <button type="button" className="icon-btn" aria-label="Add photo or video" title="Photo or video" disabled={busy || room <= 0} onClick={() => photo.current?.click()}><Icon name="image" size={20} /></button>
        <button type="button" className="icon-btn" aria-label="Add document" title="Document" disabled={busy || room <= 0} onClick={() => doc.current?.click()}><Icon name="doc" size={20} /></button>
        {allowPoll && <button type="button" className="icon-btn" aria-label="Add poll" title="Poll" disabled={!!draft.poll} onClick={() => setPollOpen(true)}><Icon name="pollBars" size={20} /></button>}
        {busy && <small className="muted">Uploading…</small>}
      </div>
      {pollOpen && <PollDialog cta="Add poll" maxOptions={10} maxLen={80} onSend={(p) => setDraft({ ...draft, poll: p })} onClose={() => setPollOpen(false)} />}
    </div>
  );
}

/** What to send to the server for a draft. */
export function draftBody(text: string, draft: Draft, mentions: { id: number }[]): PostBody {
  return {
    text,
    ...(draft.media.length ? { media: draft.media.map((m) => m.id) } : {}),
    ...(draft.poll ? { poll: draft.poll } : {}),
    ...(mentions.length ? { mentions: mentions.map((m) => ({ id: m.id })) } : {}),
  };
}
export const draftEmpty = (text: string, d: Draft) => !text.trim() && d.media.length === 0 && !d.poll;
