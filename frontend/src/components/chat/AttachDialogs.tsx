import { useEffect, useRef, useState } from 'react';
import { Dialog } from '../Dialog';
import { Icon } from '../Icon';
import { Avatar } from '../Avatar';
import { checkPoll } from '../../lib/pollCheck';
import { useContacts } from '../../contexts/ContactsContext';
import type { Payload } from '../../lib/e2ee';
import { describeGeoError, geoUnavailableReason, LIVE_DURATIONS } from '../../lib/liveLocation';

/* ---------------- location ---------------- */
type Fix = { lat: number; lng: number; accuracy: number };
export function LocationDialog({ onSend, onClose }: { onSend: (p: Payload, live: boolean) => void; onClose: () => void }) {
  const [fix, setFix] = useState<Fix | null>(null);
  const [err, setErr] = useState<string | null>(geoUnavailableReason());
  const [label, setLabel] = useState('');
  const [dur, setDur] = useState<number>(LIVE_DURATIONS[1].ms);
  useEffect(() => {
    if (geoUnavailableReason()) return;
    navigator.geolocation.getCurrentPosition(
      (p) => setFix({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
      (e) => setErr(describeGeoError(e)),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 10000 },
    );
  }, []);
  const base = (live: boolean): Payload => ({
    location: { lat: fix!.lat, lng: fix!.lng, accuracy: Math.round(fix!.accuracy), label: label.trim() || undefined, ...(live ? { live: { until: Date.now() + dur, updatedAt: Date.now(), duration: dur } } : {}) },
  });
  const durLabel = LIVE_DURATIONS.find((d) => d.ms === dur)!.short;
  return (
    <Dialog title="Share location" onClose={onClose}>
      <div className="loc-pick">
        {!fix && !err && <p className="hint" role="status"><span className="vp-spin" style={{ position: 'static', display: 'inline-block', width: 18, height: 18, borderWidth: 2, verticalAlign: 'middle', marginRight: 8 }} />Finding you…</p>}
        {err && <p className="field-error" role="alert">{err}</p>}
        {fix && (
          <>
            <div className="loc-now"><Icon name="pinMap" size={26} /><div><strong>Your current location</strong><small className="hint">{fix.lat.toFixed(5)}, {fix.lng.toFixed(5)} · accurate to about {Math.round(fix.accuracy)} m</small></div></div>
            <label className="field"><span>Add a caption (optional)</span><input value={label} maxLength={80} placeholder="e.g. Meet me here" onChange={(e) => setLabel(e.target.value)} /></label>
            <div className="field"><span id="loc-dur-l">Share live for</span>
              <div className="loc-seg" role="radiogroup" aria-labelledby="loc-dur-l">
                {LIVE_DURATIONS.map((d) => <button key={d.ms} type="button" role="radio" aria-checked={dur === d.ms} className={dur === d.ms ? 'on' : ''} onClick={() => setDur(d.ms)}>{d.label}</button>)}
              </div>
            </div>
            <div className="loc-actions">
              <button className="btn btn-primary" onClick={() => { onSend(base(true), true); onClose(); }}><Icon name="live" size={18} /> Share live location · {durLabel}</button>
              <button className="btn" onClick={() => { onSend(base(false), false); onClose(); }}><Icon name="pinMap" size={18} /> Send current location</button>
            </div>
            <p className="hint">Locations are end-to-end encrypted like messages. Live location only updates while MYYCHAT stays open on this device: close the tab or app and sharing pauses until you reopen it. It stops automatically after {durLabel}, or when you press Stop.</p>
          </>
        )}
      </div>
    </Dialog>
  );
}

/* ---------------- contact ---------------- */
export function ContactDialog({ onSend, onClose }: { onSend: (p: Payload) => void; onClose: () => void }) {
  const { contacts } = useContacts();
  const [q, setQ] = useState('');
  const [manual, setManual] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const list = contacts.map((c) => c.user).filter((u) => (u.name + (u.email ?? '') + (u.phone ?? '')).toLowerCase().includes(q.toLowerCase()));
  return (
    <Dialog title="Share a contact" onClose={onClose}>
      {!manual ? (
        <>
          <input className="search-in" placeholder="Search your contacts" aria-label="Search contacts" value={q} onChange={(e) => setQ(e.target.value)} />
          <ul className="plist pick-list" style={{ maxHeight: 280, overflow: 'auto' }}>
            {list.length === 0 && <li className="hint">No contacts found.</li>}
            {list.map((u) => (
              <li key={u.id}>
                <Avatar name={u.name} src={u.avatar_url} id={u.id} size={36} />
                <span className="pname">{u.name}<small className="hint">{u.email || u.phone || u.about}</small></span>
                <button className="btn btn-sm btn-primary" onClick={() => { onSend({ contact: { name: u.name, email: u.email, phone: u.phone, user_id: u.id } }); onClose(); }}>Send</button>
              </li>
            ))}
          </ul>
          <button className="btn btn-ghost" onClick={() => setManual(true)}><Icon name="plus" size={16} /> Enter a contact by hand</button>
        </>
      ) : (
        <form className="form" onSubmit={(e) => { e.preventDefault(); if (name.trim()) { onSend({ contact: { name: name.trim(), phone: phone.trim() || undefined } }); onClose(); } }}>
          <label className="field"><span>Name</span><input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} required /></label>
          <label className="field"><span>Phone (optional)</span><input value={phone} maxLength={30} inputMode="tel" onChange={(e) => setPhone(e.target.value)} /></label>
          <div className="row"><button type="button" className="btn" onClick={() => setManual(false)}>Back</button><button className="btn btn-primary" disabled={!name.trim()}>Send contact</button></div>
        </form>
      )}
    </Dialog>
  );
}

/* ---------------- poll ---------------- */
export interface PollDraft { question: string; options: string[]; multiple: boolean; closes_at: string | null }
export function PollDialog({ onSend, onClose, cta = 'Send poll', maxOptions = 12, maxLen = 100 }: { onSend: (d: PollDraft) => void; onClose: () => void; cta?: string; maxOptions?: number; maxLen?: number }) {
  const [question, setQuestion] = useState('');
  const [opts, setOpts] = useState(['', '']);
  const [multiple, setMultiple] = useState(false);
  const [closes, setCloses] = useState('0');
  const filled = opts.map((o) => o.trim()).filter(Boolean);
  const [touched, setTouched] = useState<{ q: boolean; opts: boolean[] }>({ q: false, opts: [] });
  const touchOpt = (i: number) => setTouched((t) => ({ ...t, opts: Object.assign([...t.opts], { [i]: true }) }));
  const prob = checkPoll({ question, options: opts, maxLen, maxOptions, touched });
  const ok = prob.ok;
  return (
    <Dialog title="Create a poll" onClose={onClose} wide footer={
      <>
        <button className="btn" onClick={onClose}>Cancel</button>
        {!ok && prob.summary && <span className="poll-hint" role="status">{prob.summary}</span>}
        <button className="btn btn-primary" disabled={!ok} title={prob.summary ?? undefined} onClick={() => { onSend({ question: question.trim(), options: filled, multiple, closes_at: closes === '0' ? null : new Date(Date.now() + Number(closes) * 3600_000).toISOString() }); onClose(); }}>{cta}</button>
      </>
    }>
      <div className="form">
        <label className="field"><span>Question</span><input value={question} placeholder="Ask a question" aria-invalid={!!prob.question} onChange={(e) => setQuestion(e.target.value)} onBlur={() => setTouched((t) => ({ ...t, q: true }))} />{prob.question && <p className="form-warn" role="alert">{prob.question}</p>}</label>
        <div className="field"><span>Options</span>
          {opts.map((o, i) => (
            <div className="poll-opt-wrap" key={i}>
            <div className={`poll-opt-row${prob.options[i] ? ' bad' : ''}`}>
              <input aria-label={`Option ${i + 1}`} aria-invalid={!!prob.options[i]} value={o} placeholder={`Option ${i + 1}`} onBlur={() => touchOpt(i)} onChange={(e) => setOpts((l) => l.map((x, k) => (k === i ? e.target.value : x)))} />
              {opts.length > 2 && <button type="button" className="icon-btn" aria-label={`Remove option ${i + 1}`} onClick={() => setOpts((l) => l.filter((_, k) => k !== i))}><Icon name="close" size={16} /></button>}
            </div>
            {prob.options[i] && <p className="form-warn" role="alert">{prob.options[i]}</p>}
            </div>
          ))}
          {opts.length >= maxOptions && <p className="form-warn" role="status">That is the most options a poll can have ({maxOptions}).</p>}
          {opts.length < maxOptions && <button type="button" className="btn btn-sm" onClick={() => setOpts((l) => [...l, ''])}><Icon name="plus" size={16} /> Add option</button>}
        </div>
        <label className="check-row"><input type="checkbox" checked={multiple} onChange={(e) => setMultiple(e.target.checked)} /><span>Allow multiple answers</span></label>
        <label className="field"><span>Closes</span>
          <select value={closes} onChange={(e) => setCloses(e.target.value)}><option value="0">Never (I will close it)</option><option value="1">In 1 hour</option><option value="24">In 24 hours</option><option value="168">In 7 days</option></select>
        </label>
      </div>
    </Dialog>
  );
}

/* ---------------- GIF ---------------- */
interface GifHit { id: string; title: string; url: string; preview: string; w: number; h: number }
const KEY = (import.meta.env.VITE_GIPHY_API_KEY as string | undefined) ?? '';
export function GifDialog({ onSend, onUpload, onClose }: { onSend: (g: NonNullable<Payload['gif']>) => void; onUpload: (f: File) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<GifHit[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!KEY) return;
    const ctl = new AbortController();
    const t = window.setTimeout(async () => {
      setBusy(true);
      setErr(null);
      try {
        const u = `https://api.giphy.com/v1/gifs/${q.trim() ? 'search' : 'trending'}?api_key=${encodeURIComponent(KEY)}&limit=24&rating=pg-13${q.trim() ? `&q=${encodeURIComponent(q.trim())}` : ''}`;
        const r = await fetch(u, { signal: ctl.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
        if (!r.ok) throw new Error('GIF search is unavailable right now.');
        const j = (await r.json()) as { data: { id: string; title: string; images: Record<string, { url: string; width: string; height: string }> }[] };
        setHits(j.data.map((d) => ({ id: d.id, title: d.title, url: d.images.fixed_height.url, preview: d.images.fixed_height_small?.url ?? d.images.fixed_height.url, w: Number(d.images.fixed_height.width), h: Number(d.images.fixed_height.height) })));
      } catch (e) {
        if ((e as Error).name !== 'AbortError') setErr((e as Error).message);
      } finally {
        setBusy(false);
      }
    }, 350);
    return () => { window.clearTimeout(t); ctl.abort(); };
  }, [q]);
  return (
    <Dialog title="Send a GIF" onClose={onClose} wide>
      {KEY ? (
        <>
          <input className="search-in" placeholder="Search GIFs" aria-label="Search GIFs" value={q} onChange={(e) => setQ(e.target.value)} />
          {err && <p className="field-error" role="alert">{err}</p>}
          <div className="gif-grid" aria-busy={busy}>
            {hits.map((h) => <button key={h.id} className="gif-cell" aria-label={h.title || 'GIF'} onClick={() => { onSend({ url: h.url, w: h.w, h: h.h, title: h.title }); onClose(); }}><img src={h.preview} alt={h.title} loading="lazy" /></button>)}
          </div>
          <p className="hint">GIFs come from GIPHY. Choosing one lets GIPHY see that it was loaded. Messages stay encrypted.</p>
        </>
      ) : (
        <p className="hint">GIF search needs a GIPHY key (set <code>VITE_GIPHY_API_KEY</code> when building). You can still send any GIF file from your device.</p>
      )}
      <input ref={file} type="file" accept="image/gif" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) { onUpload(f); onClose(); } }} />
      <button className="btn" onClick={() => file.current?.click()}><Icon name="image" size={18} /> Choose a GIF from your device</button>
    </Dialog>
  );
}
