import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useRealtime, type DecMsg } from '../../contexts/RealtimeContext';
import { useContacts } from '../../contexts/ContactsContext';
import { useMe } from '../../contexts/AuthContext';
import { attachmentUrl } from '../../lib/attachments';
import { Avatar } from '../Avatar';
import { Icon } from '../Icon';
import { LocationViewer } from './LocationViewer';
import { fmtAgo, fmtLeft } from '../../lib/liveLocation';

/* ---------------- location ---------------- */
const Z = 15;
function tileFor(lat: number, lng: number) {
  const n = 2 ** Z;
  const x = ((lng + 180) / 360) * n;
  const r = (lat * Math.PI) / 180;
  const y = ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n;
  return { tx: Math.floor(x), ty: Math.floor(y), fx: x - Math.floor(x), fy: y - Math.floor(y) };
}
export const isLiveNow = (m: DecMsg) => !!m.payload?.location?.live && !m.payload.location.live.stopped && m.payload.location.live.until > Date.now();

export function LocationCard({ m, mine }: { m: DecMsg; mine: boolean }) {
  const rt = useRealtime();
  const loc = m.payload!.location!;
  const [, tick] = useState(0);
  const [failed, setFailed] = useState(typeof navigator !== 'undefined' && navigator.onLine === false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!loc.live) return;
    const t = window.setInterval(() => tick((x) => x + 1), 5000);
    return () => window.clearInterval(t);
  }, [loc.live]);
  const t = useMemo(() => tileFor(loc.lat, loc.lng), [loc.lat, loc.lng]);
  const live = isLiveNow(m);
  const stop = () => void rt.updatePayload(m, { ...m.payload!, location: { ...loc, live: { ...loc.live!, stopped: true } } });
  return (
    <div className="card-loc">
      <button type="button" className="loc-map" onClick={() => setOpen(true)} aria-label={live ? 'Open live location' : `Open location ${loc.lat.toFixed(4)}, ${loc.lng.toFixed(4)}`}>
        {!failed && (
          <div className="loc-tiles" style={{ transform: `translate(${-(1 + t.fx) * 256 + 130}px, ${-(1 + t.fy) * 256 + 70}px)` }}>
            {[-1, 0, 1].flatMap((dy) => [-1, 0, 1].map((dx) => (
              <img key={`${dx}${dy}`} alt="" draggable={false} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)}
                src={`https://tile.openstreetmap.org/${Z}/${t.tx + dx}/${t.ty + dy}.png`} style={{ left: (dx + 1) * 256, top: (dy + 1) * 256 }} />
            )))}
          </div>
        )}
        <span className={`loc-pin${live ? ' live' : ''}`}><Icon name="pinMap" size={30} filled /></span>
        {live && <span className="loc-live-chip"><i /> LIVE</span>}
      </button>
      <div className="loc-info">
        <span className={`loc-badge${live ? ' live' : ''}`} aria-hidden="true"><Icon name="pinMap" size={18} /></span>
        <div className="loc-text">
          <strong>{live ? 'Live location' : loc.live ? 'Live location ended' : loc.label || 'Shared location'}</strong>
          <small>{loc.live && live ? `Updated ${fmtAgo(Date.now() - loc.live.updatedAt)} · ${fmtLeft(loc.live.until - Date.now())}` : `${loc.lat.toFixed(5)}, ${loc.lng.toFixed(5)}`}{loc.label && (live || loc.live) ? ` · ${loc.label}` : ''}</small>
        </div>
      </div>
      <div className="loc-btns">
        <a className="loc-btn" href={`https://www.google.com/maps?q=${loc.lat},${loc.lng}`} target="_blank" rel="noopener noreferrer">Open in Maps</a>
        {live && mine ? <button type="button" className="loc-btn stop" onClick={stop}>Stop sharing</button> : <button type="button" className="loc-btn" onClick={() => setOpen(true)}>{live ? 'View live' : 'View'}</button>}
      </div>
      {failed && <small className="loc-fail">Map preview unavailable. Tap View to open.</small>}
      {open && <LocationViewer loc={loc} mine={mine} onStop={stop} onClose={() => setOpen(false)} />}
    </div>
  );
}

/* ---------------- contact ---------------- */
export function ContactCard({ m }: { m: DecMsg }) {
  const c = m.payload!.contact!;
  const me = useMe();
  const rt = useRealtime();
  const contacts = useContacts();
  const nav = useNavigate();
  const known = c.user_id ? contacts.isContact(c.user_id) : false;
  return (
    <div className="card-contact">
      <div className="cc-head">
        <Avatar name={c.name} id={c.user_id ?? c.name} size={52} />
        <div className="cc-name"><strong>{c.name}</strong><small>{c.user_id ? 'On MYYCHAT' : 'Contact card'}</small></div>
      </div>
      {(c.phone || c.email) && (
        <ul className="cc-info">
          {c.phone && <li><Icon name="phone" size={15} /><span>{c.phone}</span></li>}
          {c.email && <li><Icon name="mail" size={15} /><span>{c.email}</span></li>}
        </ul>
      )}
      <div className="cc-actions">
        {c.user_id && c.user_id !== me.id && <button type="button" className="cc-btn primary" onClick={() => { void rt.openDirect(c.user_id!).then((conv) => nav(`/chats/${conv.id}`)); }}><Icon name="chat" size={15} /> Message</button>}
        {c.user_id && c.user_id !== me.id && !known && <button type="button" className="cc-btn" onClick={() => void contacts.add(c.user_id!)}><Icon name="plus" size={15} /> Add contact</button>}
        {c.phone && <a className="cc-btn" href={`tel:${c.phone}`}><Icon name="phone" size={15} /> Call</a>}
      </div>
    </div>
  );
}

/* ---------------- poll ---------------- */
export function PollCard({ m, mine }: { m: DecMsg; mine: boolean }) {
  const rt = useRealtime();
  const me = useMe();
  const spec = m.payload?.poll;
  const st = m.poll;
  if (!spec || !st) return <p className="text">Poll unavailable</p>;
  const closed = !!st.closed_at || (!!st.closes_at && new Date(st.closes_at).getTime() < Date.now());
  const counts = spec.options.map((_, i) => (st.votes[String(i)] ?? []).length);
  const voters = new Set(Object.values(st.votes).flat()).size;
  const mineVotes = new Set(st.my_votes.length ? st.my_votes : spec.options.map((_, i) => i).filter((i) => (st.votes[String(i)] ?? []).includes(me.id)));
  const toggle = (i: number) => {
    if (closed || m.id < 0) return;
    let next: number[];
    if (st.multiple) next = mineVotes.has(i) ? [...mineVotes].filter((x) => x !== i) : [...mineVotes, i];
    else next = mineVotes.has(i) ? [] : [i];
    void rt.vote(m, next);
  };
  return (
    <div className="card-poll" role="group" aria-label={`Poll: ${spec.question}`}>
      <div className="poll-q"><Icon name="pollBars" size={18} /> <strong>{spec.question}</strong></div>
      <small className="hint">{closed ? 'Poll closed' : st.multiple ? 'Select one or more' : 'Select one'}</small>
      {spec.options.map((o, i) => {
        const pct = voters ? Math.round((counts[i] / voters) * 100) : 0;
        return (
          <button key={i} type="button" className={`poll-opt${mineVotes.has(i) ? ' mine' : ''}`} disabled={closed || m.id < 0} aria-pressed={mineVotes.has(i)} onClick={() => toggle(i)}>
            <i className="poll-fill" style={{ width: `${pct}%` }} />
            <span className="poll-check">{mineVotes.has(i) && <Icon name="check" size={14} />}</span>
            <span className="poll-label">{o}</span>
            <span className="poll-n">{counts[i]}</span>
          </button>
        );
      })}
      <div className="poll-foot"><small>{voters} vote{voters === 1 ? '' : 's'}</small>{mine && !closed && m.id > 0 && <button className="btn btn-sm" onClick={() => void rt.closePoll(m)}>End poll</button>}</div>
    </div>
  );
}

/* ---------------- gif ---------------- */
export function GifCard({ gif }: { gif: NonNullable<DecMsg['payload']>['gif'] & object }) {
  const w = Math.min(gif.w || 240, 260);
  return (
    <div className="card-gif" style={{ width: w, aspectRatio: `${gif.w || 4} / ${gif.h || 3}` }}>
      <img src={gif.url} alt={gif.title || 'GIF'} loading="lazy" referrerPolicy="no-referrer" />
      <span className="gif-badge">GIF</span>
    </div>
  );
}

/* ---------------- video thumbnail inside a bubble ---------------- */
export function VideoThumb({ m, onOpen }: { m: DecMsg; onOpen: () => void }) {
  const att = m.payload!.attachment!;
  const [url, setUrl] = useState<string | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    if (m.attachment?.id == null) return;
    let alive = true;
    attachmentUrl(m.attachment.id, m.attachment.url, att).then((u) => alive && setUrl(u)).catch(() => alive && setErr(true));
    return () => { alive = false; };
  }, [m.attachment?.id, m.attachment?.url, att]);
  const d = m.payload?.videoDuration;
  if (err) return <p className="att-err">Video unavailable</p>;
  return (
    <button type="button" className="card-video" onClick={onOpen} aria-label={`Play video ${att.name}`} style={{ aspectRatio: m.payload?.w && m.payload?.h ? `${m.payload.w} / ${m.payload.h}` : '16 / 9' }}>
      {url ? <video src={`${url}#t=0.1`} preload="metadata" muted playsInline /> : <div className="skeleton" style={{ position: 'absolute', inset: 0 }} />}
      <span className="cv-play"><Icon name="play" size={26} filled /></span>
      {d ? <span className="cv-dur">{Math.floor(d / 60)}:{String(Math.round(d % 60)).padStart(2, '0')}</span> : null}
    </button>
  );
}

/* ---------------- reactions ---------------- */
export const QUICK = ['👍', '❤️', '😂', '😮', '😢', '🙏'];
export function ReactionRow({ m, meId, onReact }: { m: DecMsg; meId: number; onReact: (e: string | null) => void }) {
  const rows = (m.reactions ?? []).filter((r) => r.user_ids.length);
  if (!rows.length) return null;
  return (
    <div className="react-row" role="group" aria-label="Reactions">
      {rows.map((r) => {
        const mine = r.user_ids.includes(meId);
        return <button key={r.emoji} type="button" className={`react-chip${mine ? ' mine' : ''}`} aria-pressed={mine} aria-label={`${r.emoji} ${r.user_ids.length}`} onClick={() => onReact(mine ? null : r.emoji)}>{r.emoji}<b>{r.user_ids.length}</b></button>;
      })}
    </div>
  );
}
