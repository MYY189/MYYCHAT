import { useEffect, useState, type ReactNode } from 'react';
import { CATEGORIES, categoryLabel, proApi, type Insights, type SettingsPatch, type SpaceX, type Topic } from '../../api/spacesPro';
import { useSpaces } from '../../contexts/SpacesContext';
import { useToast } from '../../contexts/ToastContext';
import { fmtDateTime } from '../../lib/util';
import { ConfirmDialog } from '../ConfirmDialog';

const Sec = ({ title, children, open }: { title: string; children: ReactNode; open?: boolean }) => (
  <details className="sx-sec" open={open}><summary>{title}</summary><div className="stack sx-sec-body">{children}</div></details>
);

function TopicRow({ space, t, onDone }: { space: SpaceX; t: Topic; onDone: () => void }) {
  const toast = useToast();
  const [name, setName] = useState(t.name);
  const [del, setDel] = useState(false);
  const save = async (b: Partial<Omit<Topic, 'id'>>) => {
    try { await proApi.editTopic(space.id, t.id, b); onDone(); } catch (e) { toast.error(e); }
  };
  return (
    <li className="sx-topic-row">
      <div className="row wrap">
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} aria-label={`Topic name ${t.name}`} className="grow" />
        <button className="btn btn-sm" disabled={!name.trim() || name === t.name} onClick={() => void save({ name })}>Rename</button>
        <button className="btn btn-sm btn-danger" aria-label={`Delete topic ${t.name}`} onClick={() => setDel(true)}>Delete</button>
      </div>
      <label className="check-row"><input type="checkbox" checked={t.announce_only} onChange={(e) => void save({ announce_only: e.target.checked })} /><span>Announce only (editors and admins post)</span></label>
      {space.kind === 'community' && (
        <label className="check-row"><input type="checkbox" checked={t.members_can_post} disabled={t.announce_only} onChange={(e) => void save({ members_can_post: e.target.checked })} /><span>Members can post here</span></label>
      )}
      {del && <ConfirmDialog title={`Delete topic ${t.name}?`} body="Posts stay, they just lose the topic." confirmLabel="Delete" danger onClose={() => setDel(false)} onConfirm={async () => { try { await proApi.deleteTopic(space.id, t.id); onDone(); setDel(false); } catch (e) { toast.error(e); setDel(false); } }} />}
    </li>
  );
}

function InsightsPanel({ id }: { id: number }) {
  const toast = useToast();
  const [d, setD] = useState<Insights | null>(null);
  useEffect(() => { void proApi.insights(id).then(setD).catch((e) => toast.error(e)); }, [id, toast]);
  if (!d) return <p className="hint">Loading…</p>;
  const days = Object.entries(d.joins_by_day).sort();
  const maxJ = Math.max(1, ...days.map(([, n]) => n));
  return (
    <div className="stack sx-insights">
      <div className="sx-stats">
        {([['Members', d.members], ['Joined (30 d)', d.joined_30d], ['Posts', d.posts], ['Views', d.views_total], ['Reactions', d.reactions_total], ['Replies', d.comments_total]] as const).map(([l, n]) => (
          <div key={l} className="sx-stat"><b>{n}</b><small className="muted">{l}</small></div>
        ))}
      </div>
      <h4>Joins by day</h4>
      {days.length === 0 ? <p className="hint">No one joined in the last 30 days.</p> : (
        <ul className="sx-bars" aria-label="Joins by day">
          {days.map(([day, n]) => <li key={day}><small>{day.slice(5)}</small><i style={{ width: `${(n / maxJ) * 100}%` }} /><b>{n}</b></li>)}
        </ul>
      )}
      <h4>Top posts</h4>
      {d.top_posts.length === 0 ? <p className="hint">No posts yet.</p> : (
        <ol className="sx-top">
          {d.top_posts.map((p) => <li key={p.id}><span className="ellipsis">{p.text}</span><small className="muted">{p.views} views · {p.reactions} reactions · {p.comments} replies</small></li>)}
        </ol>
      )}
      <h4>Polls</h4>
      {d.polls.length === 0 ? <p className="hint">No polls yet.</p> : d.polls.map((p) => (
        <div key={p.post_id} className="sx-card"><b>{p.question}</b><small className="muted block">{p.voters} voted</small>
          {p.options.map((o, i) => <div key={i} className="row between"><span>{o.text}</span><b>{o.votes}</b></div>)}</div>
      ))}
      <small className="muted">Pending requests: {d.pending_requests} · Open reports: {d.open_reports} · {fmtDateTime(new Date().toISOString())}</small>
    </div>
  );
}

/** Settings, topics, archive, retention, export and insights. Owners and admins only. */
export function AdminSettings({ space }: { space: SpaceX }) {
  const toast = useToast();
  const sp = useSpaces();
  const [category, setCategory] = useState(space.category);
  const [mode, setMode] = useState(space.join_mode);
  const [question, setQuestion] = useState(space.join_question);
  const [welcome, setWelcome] = useState(space.welcome);
  const [rules, setRules] = useState(space.rules);
  const [slow, setSlow] = useState(String(space.slow_mode_seconds));
  const [words, setWords] = useState((space.banned_words ?? []).join(', '));
  const [keep, setKeep] = useState(String(space.retention_days));
  const [topicName, setTopicName] = useState('');
  const [archive, setArchive] = useState(false);
  const [insights, setInsights] = useState(false);

  const patch = async (b: SettingsPatch, ok = 'Saved') => {
    try { await proApi.update(space.id, b); await sp.reload(); toast.success(ok); } catch (e) { toast.error(e); }
  };
  const reload = () => void sp.reload();
  const num = (s: string) => Math.max(0, Math.floor(Number(s) || 0));

  return (
    <>
      <Sec title="Settings">
        <label className="field"><span>Category</span>
          <select value={category} onChange={(e) => { setCategory(e.target.value); void patch({ category: e.target.value }); }} aria-label="Category">
            <option value="">None</option>{CATEGORIES.map((c) => <option key={c} value={c}>{categoryLabel(c)}</option>)}
          </select></label>
        <label className="field"><span>Who can join</span>
          <select value={mode} onChange={(e) => { const v = e.target.value as 'open' | 'approval'; setMode(v); void patch({ join_mode: v }); }} aria-label="Join mode">
            <option value="open">Anyone with the link or by search</option><option value="approval">Admins approve each request</option>
          </select></label>
        {mode === 'approval' && (
          <label className="field"><span>Question for people who ask to join</span>
            <input value={question} maxLength={200} onChange={(e) => setQuestion(e.target.value)} onBlur={() => question !== space.join_question && void patch({ join_question: question })} aria-label="Join question" /></label>
        )}
        <label className="field"><span>Welcome message</span><textarea value={welcome} maxLength={1000} rows={3} onChange={(e) => setWelcome(e.target.value)} aria-label="Welcome message" /></label>
        <label className="field"><span>Rules (people accept them before commenting)</span><textarea value={rules} maxLength={2000} rows={4} onChange={(e) => setRules(e.target.value)} aria-label="Rules" /></label>
        <div><button className="btn btn-sm btn-primary" disabled={welcome === space.welcome && rules === space.rules} onClick={() => void patch({ welcome, rules })}>Save welcome and rules</button></div>
        <label className="field"><span>Slow mode (seconds between posts for members, 0 = off)</span>
          <input type="number" min={0} max={3600} value={slow} onChange={(e) => setSlow(e.target.value)} aria-label="Slow mode seconds" /></label>
        <label className="field"><span>Banned words (comma separated)</span><input value={words} onChange={(e) => setWords(e.target.value)} aria-label="Banned words" /></label>
        <label className="field"><span>Delete posts older than (days, 0 = keep forever)</span>
          <input type="number" min={0} max={3650} value={keep} onChange={(e) => setKeep(e.target.value)} aria-label="Retention days" /></label>
        <div><button className="btn btn-sm btn-primary" onClick={() => void patch({ slow_mode_seconds: Math.min(3600, num(slow)), retention_days: Math.min(3650, num(keep)), banned_words: words.split(',').map((w) => w.trim()).filter(Boolean) })}>Save limits</button></div>
      </Sec>

      <Sec title="Topics">
        <ul className="plain-list sx-topic-list">{space.topics.map((t) => <TopicRow key={t.id} space={space} t={t} onDone={reload} />)}</ul>
        {space.topics.length === 0 && <p className="hint">No topics yet. Topics group posts into chips people can filter by.</p>}
        <form className="row" onSubmit={(e) => { e.preventDefault(); const n = topicName.trim(); if (n) void proApi.addTopic(space.id, { name: n }).then(() => { setTopicName(''); reload(); }).catch((x) => toast.error(x)); }}>
          <input value={topicName} onChange={(e) => setTopicName(e.target.value)} maxLength={40} placeholder="New topic" aria-label="New topic name" className="grow" />
          <button className="btn btn-sm btn-primary" disabled={!topicName.trim()}>Add topic</button>
        </form>
      </Sec>

      <Sec title="Archive and export">
        <div className="row wrap">
          <button className="btn btn-sm" onClick={() => (space.archived ? void patch({ archived: false }, 'Unarchived') : setArchive(true))}>{space.archived ? `Unarchive ${space.kind}` : `Archive ${space.kind}`}</button>
          <button className="btn btn-sm" onClick={() => void proApi.exportFile(space.id, 'json').catch((e) => toast.error(e))}>Export JSON</button>
          <button className="btn btn-sm" onClick={() => void proApi.exportFile(space.id, 'csv').catch((e) => toast.error(e))}>Export CSV</button>
        </div>
        <p className="hint">Archived spaces are read-only for everyone. Exports include every post, drafts and replies.</p>
      </Sec>

      <Sec title="Insights">
        {insights ? <InsightsPanel id={space.id} /> : <div><button className="btn btn-sm" onClick={() => setInsights(true)}>Show insights</button></div>}
      </Sec>
      {archive && <ConfirmDialog title={`Archive ${space.name}?`} body="Nobody can post, react or comment until you unarchive it." confirmLabel="Archive" onClose={() => setArchive(false)} onConfirm={async () => { await patch({ archived: true }, 'Archived'); setArchive(false); }} />}
    </>
  );
}
