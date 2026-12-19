import { useEffect, useState, type FormEvent } from 'react';
import { spacesApi } from '../../api/endpoints';
import type { Space, SpaceKind } from '../../api/types';
import { CATEGORIES, categoryLabel, isPending, proApi, type SpacePreviewX } from '../../api/spacesPro';
import { VerifiedBadge } from './bits';
import { errMessage } from '../../api/client';
import { Dialog } from '../Dialog';
import { Avatar } from '../Avatar';

export function CreateSpaceDialog({ kind, onKind, onClose, onCreated }: { kind: SpaceKind; onKind: (k: SpaceKind) => void; onClose: () => void; onCreated: (s: Space) => void }) {
  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [pub, setPub] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      onCreated(await spacesApi.create({ kind, name, description: desc, is_public: kind === 'channel' && pub }));
    } catch (x) {
      setErr(errMessage(x));
      setBusy(false);
    }
  };
  return (
    <Dialog title={kind === 'community' ? 'New community' : 'New channel'} onClose={onClose}>
      <form className="stack" onSubmit={(e) => void submit(e)}>
        <div className="seg" role="radiogroup" aria-label="Type">
          {(['community', 'channel'] as const).map((k) => (
            <button type="button" key={k} role="radio" aria-checked={kind === k} className={kind === k ? 'on' : ''} onClick={() => onKind(k)}>{k === 'community' ? 'Community' : 'Channel'}</button>
          ))}
        </div>
        <p className="hint">
          {kind === 'community'
            ? 'A private space for a group of people: admins post announcements, members can read, react and comment. Members cannot see each other. Only admins see the member list.'
            : 'A one-way channel: only admins post, followers read and react. Followers are hidden from everyone except admins.'}
        </p>
        <label className="field"><span>Name</span><input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required /></label>
        <label className="field"><span>Description (optional)</span><textarea value={desc} onChange={(e) => setDesc(e.target.value)} maxLength={500} rows={3} /></label>
        {kind === 'channel' && (
          <label className="toggle-row"><span><b>Public channel</b><small>Anyone can find it by name and follow. Otherwise people need your invite link.</small></span>
            <input type="checkbox" role="switch" checked={pub} onChange={(e) => setPub(e.target.checked)} /></label>
        )}
        <p className="hint">Posts are visible to the server and are not end-to-end encrypted, like WhatsApp Channels. Use a normal chat for private conversations.</p>
        {err && <p className="field-error" role="alert">{err}</p>}
        <button className="btn btn-primary" disabled={busy || !name.trim()}>{busy ? 'Creating…' : 'Create'}</button>
      </form>
    </Dialog>
  );
}

export function DiscoverDialog({ onClose, onJoined }: { onClose: () => void; onJoined: (s: Space) => void }) {
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const [sort, setSort] = useState<'new' | 'trending' | 'popular'>('new');
  const [rows, setRows] = useState<(SpacePreviewX & { joined: boolean })[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [asking, setAsking] = useState<number | null>(null);
  const [answer, setAnswer] = useState('');
  const [sent, setSent] = useState<number[]>([]);
  useEffect(() => {
    const t = window.setTimeout(() => void proApi.discover({ q, category: cat, sort }).then(setRows).catch((x) => setErr(errMessage(x))), 250);
    return () => window.clearTimeout(t);
  }, [q, cat, sort]);
  const join = async (p: SpacePreviewX, ans?: string) => {
    if (p.join_mode === 'approval' && p.join_question && ans === undefined) { setAsking(p.id); setAnswer(''); return; }
    try {
      const r = await proApi.joinPublic(p.id, ans);
      if (isPending(r)) { setSent((l) => [...l, p.id]); setAsking(null); return; }
      onJoined(r as unknown as Space);
    } catch (x) {
      setErr(errMessage(x));
    }
  };
  return (
    <Dialog title="Find channels" onClose={onClose}>
      <div className="stack sx-discover">
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search public channels" aria-label="Search public channels" />
        <div className="row wrap">
          <select value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Category filter" className="grow">
            <option value="">All categories</option>{CATEGORIES.map((c) => <option key={c} value={c}>{categoryLabel(c)}</option>)}
          </select>
          <div className="seg" role="radiogroup" aria-label="Sort by">
            {(['new', 'trending', 'popular'] as const).map((k) => (
              <button type="button" key={k} role="radio" aria-checked={sort === k} className={sort === k ? 'on' : ''} onClick={() => setSort(k)}>{k === 'new' ? 'New' : k === 'trending' ? 'Trending' : 'Popular'}</button>
            ))}
          </div>
        </div>
        {err && <p className="field-error" role="alert">{err}</p>}
        {rows?.length === 0 && <p className="hint">No public channels match. Private channels and communities can only be joined with an invite link.</p>}
        <ul className="plain-list">
          {rows?.map((p) => (
            <li key={p.id} className="sx-disc-row">
              <div className="row">
                <Avatar name={p.name} id={p.id} size={40} />
                <div className="grow"><b>{p.name}</b>{p.verified && <VerifiedBadge size={14} />}<small className="muted block">{p.member_count} followers{p.category ? ` · ${categoryLabel(p.category)}` : ''}{p.description ? ` · ${p.description}` : ''}</small></div>
                {p.joined ? <span className="pill ok">Following</span> : sent.includes(p.id) ? <span className="pill warn">Request sent</span> : <button className="btn btn-sm btn-primary" onClick={() => void join(p)}>{p.join_mode === 'approval' ? 'Request to follow' : 'Follow'}</button>}
              </div>
              {asking === p.id && (
                <form className="stack sx-ask" onSubmit={(e) => { e.preventDefault(); void join(p, answer.trim()); }}>
                  <label className="field"><span>{p.join_question}</span><input value={answer} onChange={(e) => setAnswer(e.target.value)} maxLength={500} autoFocus /></label>
                  <div className="row"><button className="btn btn-sm btn-primary" disabled={!answer.trim()}>Send request</button><button type="button" className="btn btn-sm" onClick={() => setAsking(null)}>Cancel</button></div>
                </form>
              )}
            </li>
          ))}
        </ul>
      </div>
    </Dialog>
  );
}
