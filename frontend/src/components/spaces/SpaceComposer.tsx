import { useRef, useState, type FormEvent } from 'react';
import { proApi, localToIso, toLocalInput, type ProPost, type SpaceX } from '../../api/spacesPro';
import type { Mentionable } from '../../api/types';
import { useToast } from '../../contexts/ToastContext';
import { stillMentioned, type Mention } from '../../lib/mentions';
import { checkPoll } from '../../lib/pollCheck';
import { Dialog } from '../Dialog';
import { Icon } from '../Icon';
import { MentionBox } from '../MentionBox';
import { draftBody, draftEmpty, emptyDraft, PostTools, type Draft } from '../post/PostParts';
import type { PollDraft } from '../chat/AttachDialogs';

interface EventDraft { title: string; starts_at: string; ends_at: string; place: string; link: string }

export function ScheduleDialog({ onPick, onClose }: { onPick: (iso: string) => void; onClose: () => void }) {
  const [v, setV] = useState(toLocalInput(new Date(Date.now() + 3600_000)));
  const ok = v && new Date(v).getTime() > Date.now();
  return (
    <Dialog title="Schedule post" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={!ok} onClick={() => { onPick(localToIso(v)); onClose(); }}>Schedule</button></>}>
      <label className="field"><span>Publish at</span><input type="datetime-local" value={v} min={toLocalInput(new Date())} onChange={(e) => setV(e.target.value)} aria-label="Publish at" /></label>
      {!ok && <p className="field-error">Pick a time in the future.</p>}
    </Dialog>
  );
}

function EventDialog({ initial, onSave, onClose }: { initial: EventDraft | null; onSave: (e: EventDraft) => void; onClose: () => void }) {
  const [e, setE] = useState<EventDraft>(initial ?? { title: '', starts_at: toLocalInput(new Date(Date.now() + 86400_000)), ends_at: '', place: '', link: '' });
  const set = (k: keyof EventDraft) => (ev: { target: { value: string } }) => setE({ ...e, [k]: ev.target.value });
  const bad = !e.title.trim() || !e.starts_at || (e.ends_at !== '' && new Date(e.ends_at) <= new Date(e.starts_at)) || (e.link !== '' && !/^https?:\/\/|^\/meet\//.test(e.link));
  return (
    <Dialog title="Add an event" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={bad} onClick={() => { onSave(e); onClose(); }}>Add event</button></>}>
      <div className="stack">
        <label className="field"><span>Event title</span><input value={e.title} onChange={set('title')} maxLength={120} /></label>
        <label className="field"><span>Starts</span><input type="datetime-local" value={e.starts_at} onChange={set('starts_at')} /></label>
        <label className="field"><span>Ends (optional)</span><input type="datetime-local" value={e.ends_at} onChange={set('ends_at')} /></label>
        <label className="field"><span>Place (optional)</span><input value={e.place} onChange={set('place')} maxLength={200} /></label>
        <label className="field"><span>Link (optional)</span><input value={e.link} onChange={set('link')} maxLength={300} placeholder="https://" inputMode="url" /></label>
        {e.link !== '' && !/^https?:\/\/|^\/meet\//.test(e.link) && <p className="field-error">The link must start with https://</p>}
        {e.ends_at !== '' && new Date(e.ends_at) <= new Date(e.starts_at) && <p className="field-error">The event must end after it starts.</p>}
      </div>
    </Dialog>
  );
}

function QuizDialog({ onSave, onClose }: { onSave: (p: PollDraft & { correct: number }) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [opts, setOpts] = useState(['', '']);
  const [right, setRight] = useState(0);
  const idx = opts.map((o, i) => ({ o: o.trim(), i })).filter((x) => x.o);
  const correct = idx.findIndex((x) => x.i === right);
  const [touched, setTouched] = useState<{ q: boolean; opts: boolean[] }>({ q: false, opts: [] });
  const touchOpt = (i: number) => setTouched((t) => ({ ...t, opts: Object.assign([...t.opts], { [i]: true }) }));
  const prob = checkPoll({ question: q, options: opts, maxLen: 80, maxOptions: 10, touched, right });
  const ok = prob.ok && correct >= 0;
  return (
    <Dialog title="Create a quiz" onClose={onClose} wide footer={<><button className="btn" onClick={onClose}>Cancel</button>{!ok && prob.summary && <span className="poll-hint" role="status">{prob.summary}</span>}<button className="btn btn-primary" disabled={!ok} title={prob.summary ?? undefined} onClick={() => { onSave({ question: q.trim(), options: idx.map((x) => x.o), multiple: false, closes_at: null, correct }); onClose(); }}>Add quiz</button></>}>
      <div className="stack">
        <label className="field"><span>Question</span><input value={q} aria-invalid={!!prob.question} onChange={(e) => setQ(e.target.value)} onBlur={() => setTouched((t) => ({ ...t, q: true }))} />{prob.question && <p className="form-warn" role="alert">{prob.question}</p>}</label>
        <fieldset className="sx-quiz-opts"><legend className="muted">Options. Mark the correct answer.</legend>
          {opts.map((o, i) => (
            <div className="poll-opt-wrap" key={i}>
            <div className={`poll-opt-row${prob.options[i] ? ' bad' : ''}`}>
              <input type="radio" name="quiz-correct" checked={right === i} onChange={() => setRight(i)} aria-label={`Correct answer is option ${i + 1}`} />
              <input aria-label={`Quiz option ${i + 1}`} value={o} aria-invalid={!!prob.options[i]} placeholder={`Option ${i + 1}`} onBlur={() => touchOpt(i)} onChange={(e) => setOpts((l) => l.map((x, k) => (k === i ? e.target.value : x)))} />
              {opts.length > 2 && <button type="button" className="icon-btn" aria-label={`Remove quiz option ${i + 1}`} onClick={() => { setOpts((l) => l.filter((_, k) => k !== i)); setRight((r) => (r >= i && r > 0 ? r - 1 : r)); }}><Icon name="close" size={16} /></button>}
            </div>
            {prob.options[i] && <p className="form-warn" role="alert">{prob.options[i]}</p>}
            </div>
          ))}
          {opts.length < 10 && <button type="button" className="btn btn-sm" onClick={() => setOpts((l) => [...l, ''])}><Icon name="plus" size={16} /> Add quiz option</button>}
        </fieldset>
        <p className="hint">People see the right answer after they vote.</p>
      </div>
    </Dialog>
  );
}

/** The post box. Editors and admins get topics, scheduling, drafts, events and quizzes; members only post in open topics. */
export function SpaceComposer({ space, tags, defaultTopic, onCreated }: { space: SpaceX; tags: Mentionable[]; defaultTopic?: number; onCreated: (p: ProPost) => void }) {
  const toast = useToast();
  const pro = space.can_write;
  const openTopics = space.topics.filter((t) => space.kind === 'community' && t.members_can_post && !t.announce_only);
  const topics = pro ? space.topics : openTopics;
  const [text, setText] = useState('');
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [topic, setTopic] = useState<string>(defaultTopic && topics.some((t) => t.id === defaultTopic) ? String(defaultTopic) : '');
  const [event, setEvent] = useState<EventDraft | null>(null);
  const [dlg, setDlg] = useState<null | 'schedule' | 'event' | 'quiz'>(null);
  const [busy, setBusy] = useState(false);
  const picked = useRef(new Map<number, Mention>());
  const needTopic = !pro;
  const empty = draftEmpty(text, draft) && !event;
  const blocked = space.archived ? 'This ' + space.kind + ' is archived.' : space.muted_until ? 'You are muted here for now.' : !pro && space.rules && !space.rules_accepted ? 'Accept the rules above to post.' : null;

  const submit = async (mode: 'now' | 'draft' | { at: string }) => {
    const t = text.trim() || (event ? event.title.trim() : '');
    if (empty || busy || (needTopic && !topic)) return;
    const body = draftBody(t, draft, stillMentioned(t, picked.current.values())) as ReturnType<typeof draftBody> & Record<string, unknown>;
    if (topic) body.topic_id = Number(topic);
    if (event) body.event = { title: event.title.trim(), starts_at: localToIso(event.starts_at), ...(event.ends_at ? { ends_at: localToIso(event.ends_at) } : {}), ...(event.place.trim() ? { place: event.place.trim() } : {}), ...(event.link.trim() ? { link: event.link.trim() } : {}) };
    if (mode === 'draft') body.draft = true;
    else if (mode !== 'now') body.publish_at = mode.at;
    setBusy(true);
    try {
      const p = await proApi.createPost(space.id, body as never);
      picked.current.clear();
      setText(''); setDraft(emptyDraft); setEvent(null);
      if (p.status === 'scheduled') toast.success('Post scheduled');
      else if (p.status === 'draft') toast.success('Draft saved');
      onCreated(p);
    } catch (x) {
      toast.error(x);
    } finally {
      setBusy(false);
    }
  };

  if (blocked && !(pro && !space.archived && !space.muted_until)) {
    return <p className="readonly-bar">{blocked}</p>;
  }
  return (
    <div className="post-compose sx-compose">
      <PostTools draft={draft} setDraft={setDraft} />
      {pro && (
        <div className="row wrap sx-compose-tools">
          <button type="button" className="btn btn-sm" disabled={!!draft.poll} onClick={() => setDlg('quiz')}>Add quiz</button>
          <button type="button" className="btn btn-sm" onClick={() => setDlg('event')}><Icon name="calendar" size={14} /> {event ? 'Edit event' : 'Add event'}</button>
          <button type="button" className="btn btn-sm" disabled={empty || busy} onClick={() => setDlg('schedule')}><Icon name="clock" size={14} /> Schedule</button>
          <button type="button" className="btn btn-sm" disabled={empty || busy} onClick={() => void submit('draft')}>Save draft</button>
        </div>
      )}
      {event && <div className="row sx-event-chip"><Icon name="calendar" size={14} /><span className="ellipsis">Event: {event.title}</span><button type="button" className="icon-btn sm" aria-label="Remove event" onClick={() => setEvent(null)}><Icon name="close" size={14} /></button></div>}
      {topics.length > 0 && (
        <label className="sx-topic-pick"><span className="muted">Topic</span>
          <select value={topic} onChange={(e) => setTopic(e.target.value)} aria-label="Topic">
            {!needTopic && <option value="">No topic</option>}
            {needTopic && <option value="">Choose a topic</option>}
            {topics.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </label>
      )}
      {!pro && openTopics.length === 0 ? null : (
        <form className="chat-form" onSubmit={(e: FormEvent) => { e.preventDefault(); void submit('now'); }}>
          <MentionBox value={text} onChange={setText} candidates={tags} onPick={(m) => picked.current.set(m.id, m)} placeholder={pro ? (space.kind === 'channel' ? 'Post to your followers' : 'Post an announcement') : 'Post in a topic'} aria-label="Write a post" rows={1} maxLength={4000}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void submit('now'); } }} />
          <button className="icon-btn primary" aria-label="Post" disabled={empty || busy || (needTopic && !topic)}><Icon name="send" /></button>
        </form>
      )}
      {space.slow_mode_seconds > 0 && !pro && <small className="hint">Slow mode: one post every {space.slow_mode_seconds} s.</small>}
      {dlg === 'schedule' && <ScheduleDialog onPick={(at) => void submit({ at })} onClose={() => setDlg(null)} />}
      {dlg === 'event' && <EventDialog initial={event} onSave={setEvent} onClose={() => setDlg(null)} />}
      {dlg === 'quiz' && <QuizDialog onSave={(p) => setDraft({ ...draft, poll: p })} onClose={() => setDlg(null)} />}
    </div>
  );
}
