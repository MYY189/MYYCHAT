import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { socialApi, spacesApi } from '../../api/endpoints';
import type { SocialPerson, SocialRel, SpacePreview } from '../../api/types';
import { useSpaces } from '../../contexts/SpacesContext';
import { useToast } from '../../contexts/ToastContext';
import { Avatar } from '../Avatar';
import { Icon } from '../Icon';
import { PersonRow } from './PostCard';

type Scope = 'all' | 'people' | 'channels';

export function ChannelRow({ c, onJoined }: { c: SpacePreview; onJoined: (c: SpacePreview) => void }) {
  const nav = useNavigate();
  const toast = useToast();
  const sp = useSpaces();
  const [busy, setBusy] = useState(false);
  const follow = async () => {
    setBusy(true);
    try {
      const s = await spacesApi.joinPublic(c.id);
      await sp.reload();
      onJoined({ ...c, joined: true });
      toast.success(`You now follow ${c.name}`);
      void s;
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <li className="soc-person">
      <Avatar name={c.name} id={c.id} size={42} />
      <button type="button" className="soc-pinfo" onClick={() => (c.joined ? nav(`/spaces/${c.id}`) : undefined)} disabled={!c.joined}>
        <strong><Icon name="speaker" size={13} /> {c.name}</strong>
        <span className="muted">{c.member_count} follower{c.member_count === 1 ? '' : 's'}{c.description ? ` · ${c.description}` : ''}</span>
      </button>
      {c.joined
        ? <button type="button" className="btn btn-sm" onClick={() => nav(`/spaces/${c.id}`)} aria-label={`Open channel ${c.name}`}>Open</button>
        : <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => void follow()} aria-label={`Follow channel ${c.name}`}>Follow</button>}
    </li>
  );
}

/** Search box for the feed: finds people (name or @handle) and public channels (name), with follow buttons. */
export function FeedSearch({ q, setQ }: { q: string; setQ: (v: string) => void }) {
  const [scope, setScope] = useState<Scope>('all');
  const [people, setPeople] = useState<SocialPerson[] | null>(null);
  const [chans, setChans] = useState<SpacePreview[] | null>(null);
  const term = q.trim().replace(/^@/, '');
  const active = term.length >= 2;
  useEffect(() => { if (!q) setScope('all'); }, [q]);

  useEffect(() => {
    if (!active) { setPeople(null); setChans(null); return; }
    let live = true;
    setPeople(null);
    setChans(null);
    const t = window.setTimeout(() => {
      socialApi.search(term).then((r) => live && setPeople(r)).catch(() => live && setPeople([]));
      spacesApi.discover(term).then((r) => live && setChans(r.filter((x) => x.kind === 'channel'))).catch(() => live && setChans([]));
    }, 250);
    return () => { live = false; window.clearTimeout(t); };
  }, [term, active]);

  const setRel = (id: number, r: SocialRel) => setPeople((l) => l && l.map((x) => (x.id === id ? { ...x, relationship: r } : x)));
  const loading = active && (people === null || chans === null);
  const showP = scope !== 'channels', showC = scope !== 'people';

  return (
    <div className="soc-search">
      <label className="soc-searchbox">
        <Icon name="search" size={18} />
        <input type="text" inputMode="search" enterKeyHint="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search people and channels" aria-label="Find people and channels" autoComplete="off" />
        {q && <button type="button" className="icon-btn" aria-label="Clear search" onClick={() => setQ('')}><Icon name="close" size={16} /></button>}
      </label>
      {q && !active && <p className="soc-hint muted">Type at least 2 letters.</p>}
      {active && (
        <div className="soc-results" role="region" aria-label="Search results" aria-busy={loading}>
          <div className="soc-chips" role="tablist" aria-label="Result type">
            {(['all', 'people', 'channels'] as const).map((s) => (
              <button key={s} type="button" role="tab" aria-selected={scope === s} className={scope === s ? 'on' : ''} onClick={() => setScope(s)}>
                {s === 'all' ? 'All' : s === 'people' ? `People${people ? ` (${people.length})` : ''}` : `Channels${chans ? ` (${chans.length})` : ''}`}
              </button>
            ))}
          </div>
          {loading && <p className="soc-hint muted">Searching…</p>}
          {showP && people && (
            <section aria-label="People results">
              <h3>People</h3>
              {people.length === 0 ? <p className="soc-hint muted">No people found. Someone appears here after they open the Feed.</p>
                : <ul className="soc-people">{people.map((u) => <PersonRow key={u.id} u={u} onChange={(r) => setRel(u.id, r)} />)}</ul>}
            </section>
          )}
          {showC && chans && (
            <section aria-label="Channel results">
              <h3>Channels</h3>
              {chans.length === 0 ? <p className="soc-hint muted">No public channels match. Private channels need an invite link.</p>
                : <ul className="soc-people">{chans.map((c) => <ChannelRow key={c.id} c={c} onJoined={(n) => setChans((l) => l && l.map((x) => (x.id === n.id ? n : x)))} />)}</ul>}
            </section>
          )}
        </div>
      )}
    </div>
  );
}
