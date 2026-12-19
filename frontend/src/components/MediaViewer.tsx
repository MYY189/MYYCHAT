import { useCallback, useEffect, useRef, useState } from 'react';
import type { DecMsg } from '../contexts/RealtimeContext';
import { attachmentUrl } from '../lib/attachments';
import { fmtBytes, fmtDateTime, saveBlob } from '../lib/util';
import { Icon } from './Icon';
import { VideoPlayer } from './VideoPlayer';

export const isVideoMsg = (m: DecMsg) => !!m.payload?.attachment?.mime?.startsWith('video/');
export const isMediaMsg = (m: DecMsg) => !m.deleted && !!m.payload?.attachment && (m.type === 'image' || (m.type === 'file' && isVideoMsg(m)));

function useUrl(m: DecMsg) {
  const [url, setUrl] = useState<string | null>(null);
  const [err, setErr] = useState(false);
  const att = m.payload?.attachment;
  const id = m.attachment?.id;
  const src = m.attachment?.url ?? '';
  useEffect(() => {
    setUrl(null);
    setErr(false);
    if (!att || id == null) return;
    let alive = true;
    attachmentUrl(id, src, att).then((u) => alive && setUrl(u)).catch(() => alive && setErr(true));
    return () => { alive = false; };
  }, [att, id, src]);
  return { url, err };
}

interface Pt { x: number; y: number }

function ZoomImage({ url, alt, onZoomed }: { url: string; alt: string; onZoomed: (z: boolean) => void }) {
  const [t, setT] = useState({ s: 1, x: 0, y: 0 });
  const pts = useRef(new Map<number, Pt>());
  const start = useRef<{ d: number; s: number } | null>(null);
  const drag = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const tr = useRef(t);
  tr.current = t;

  const set = useCallback((n: { s: number; x: number; y: number }) => {
    const s = Math.max(1, Math.min(6, n.s));
    const r = box.current?.getBoundingClientRect();
    const lim = r ? { x: (r.width * (s - 1)) / 2, y: (r.height * (s - 1)) / 2 } : { x: 0, y: 0 };
    const v = s === 1 ? { s, x: 0, y: 0 } : { s, x: Math.max(-lim.x, Math.min(lim.x, n.x)), y: Math.max(-lim.y, Math.min(lim.y, n.y)) };
    setT(v);
    onZoomed(v.s > 1.01);
  }, [onZoomed]);

  useEffect(() => { set({ s: 1, x: 0, y: 0 }); }, [url, set]);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => { e.preventDefault(); set({ ...tr.current, s: tr.current.s * (e.deltaY < 0 ? 1.15 : 1 / 1.15) }); };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [set]);

  const dist = () => { const [a, b] = [...pts.current.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
  return (
    <div
      ref={box}
      className="mv-zoom"
      style={{ touchAction: 'none', cursor: t.s > 1 ? 'grab' : 'zoom-in' }}
      onPointerDown={(e) => {
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pts.current.size === 2) start.current = { d: dist(), s: tr.current.s };
        else if (tr.current.s > 1) drag.current = { x: e.clientX, y: e.clientY, ox: tr.current.x, oy: tr.current.y };
      }}
      onPointerMove={(e) => {
        if (!pts.current.has(e.pointerId)) return;
        pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pts.current.size === 2 && start.current) set({ ...tr.current, s: (start.current.s * dist()) / start.current.d });
        else if (drag.current && tr.current.s > 1) set({ s: tr.current.s, x: drag.current.ox + e.clientX - drag.current.x, y: drag.current.oy + e.clientY - drag.current.y });
      }}
      onPointerUp={(e) => { pts.current.delete(e.pointerId); start.current = null; drag.current = null; }}
      onPointerCancel={(e) => { pts.current.delete(e.pointerId); start.current = null; drag.current = null; }}
      onDoubleClick={() => set(tr.current.s > 1 ? { s: 1, x: 0, y: 0 } : { s: 2.5, x: 0, y: 0 })}
    >
      <img src={url} alt={alt} draggable={false} style={{ transform: `translate(${t.x}px, ${t.y}px) scale(${t.s})`, transition: pts.current.size ? 'none' : 'transform 0.2s' }} />
      {t.s > 1 && <div className="mv-zoom-badge">{Math.round(t.s * 100)}%</div>}
    </div>
  );
}

function Slide({ m, active, onZoomed, onEscape }: { m: DecMsg; active: boolean; onZoomed: (z: boolean) => void; onEscape: () => void }) {
  const { url, err } = useUrl(m);
  const att = m.payload?.attachment;
  if (err) return <div className="mv-state"><Icon name="ban" size={30} /><p>This file could not be loaded.</p></div>;
  if (!url) return <div className="mv-state"><div className="vp-spin" style={{ position: 'static' }} /></div>;
  if (isVideoMsg(m)) {
    return <div className="mv-video">{active ? <VideoPlayer src={url} autoPlay title={att?.name} onEscape={onEscape} /> : <video src={url} muted preload="metadata" className="mv-ghost" />}</div>;
  }
  return <ZoomImage url={url} alt={att?.name || 'Photo'} onZoomed={active ? onZoomed : () => {}} />;
}

interface Props {
  items: DecMsg[];
  index: number;
  senderName: (m: DecMsg) => string;
  onClose: () => void;
  onForward: (m: DecMsg) => void;
}

export function MediaViewer({ items, index, senderName, onClose, onForward }: Props) {
  const [i, setI] = useState(index);
  const [zoomed, setZoomed] = useState(false);
  const [dx, setDx] = useState(0);
  const [chrome, setChrome] = useState(true);
  const root = useRef<HTMLDivElement>(null);
  const sw = useRef<{ x: number; y: number; id: number; lock: 'h' | 'v' | null } | null>(null);
  const m = items[i];

  const go = useCallback((d: number) => { setI((v) => Math.max(0, Math.min(items.length - 1, v + d))); setZoomed(false); }, [items.length]);
  useEffect(() => { root.current?.focus(); }, []);
  useEffect(() => { if (i >= items.length) setI(Math.max(0, items.length - 1)); if (!items.length) onClose(); }, [items.length, i, onClose]);

  const download = async () => {
    const att = m.payload?.attachment;
    if (!att || m.attachment?.id == null) return;
    const u = await attachmentUrl(m.attachment.id, m.attachment.url, att);
    saveBlob(await (await fetch(u)).blob(), att.name || (isVideoMsg(m) ? 'video' : 'photo'));
  };

  if (!m) return null;
  const att = m.payload?.attachment;
  const video = isVideoMsg(m);
  return (
    <div
      ref={root}
      className="mv"
      role="dialog"
      aria-modal="true"
      aria-label="Media viewer"
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.target instanceof HTMLElement && e.target.closest('.vp') && e.key !== 'Escape') return;
        if (e.key === 'Escape') onClose();
        else if (e.key === 'ArrowLeft' && !zoomed) go(-1);
        else if (e.key === 'ArrowRight' && !zoomed) go(1);
      }}
    >
      <header className={`mv-top${chrome ? '' : ' hide'}`}>
        <button className="icon-btn mv-btn" aria-label="Close viewer" onClick={onClose}><Icon name="back" /></button>
        <div className="mv-who">
          <strong>{senderName(m)}</strong>
          <small>{fmtDateTime(m.created_at)}{att ? ` · ${fmtBytes(att.size)}` : ''}</small>
        </div>
        <span className="mv-count">{i + 1} / {items.length}</span>
        <button className="icon-btn mv-btn" aria-label="Forward" title="Forward" onClick={() => onForward(m)}><Icon name="forward" /></button>
        <button className="icon-btn mv-btn" aria-label="Download" title="Download" onClick={() => void download()}><Icon name="download" /></button>
      </header>

      <div
        className="mv-stage"
        onClick={(e) => { if (e.target === e.currentTarget) setChrome((c) => !c); }}
        onPointerDown={(e) => { if (zoomed || video || (e.target as HTMLElement).closest('.vp')) return; sw.current = { x: e.clientX, y: e.clientY, id: e.pointerId, lock: null }; }}
        onPointerMove={(e) => {
          const s = sw.current;
          if (!s || s.id !== e.pointerId) return;
          const ddx = e.clientX - s.x, ddy = e.clientY - s.y;
          if (!s.lock && Math.hypot(ddx, ddy) > 10) s.lock = Math.abs(ddx) > Math.abs(ddy) ? 'h' : 'v';
          if (s.lock === 'h') setDx(ddx);
        }}
        onPointerUp={(e) => {
          const s = sw.current;
          sw.current = null;
          if (!s) return;
          const ddx = e.clientX - s.x, ddy = e.clientY - s.y;
          if (s.lock === 'h' && Math.abs(ddx) > 70) go(ddx < 0 ? 1 : -1);
          else if (s.lock === 'v' && ddy > 110) onClose();
          setDx(0);
        }}
        onPointerCancel={() => { sw.current = null; setDx(0); }}
      >
        <div className="mv-track" style={{ transform: `translateX(calc(${-i * 100}% + ${dx}px))`, transition: dx ? 'none' : 'transform 0.32s cubic-bezier(.2,.8,.2,1)' }}>
          {items.map((it, k) => (
            <div className="mv-slide" key={it.id} aria-hidden={k !== i}>
              {Math.abs(k - i) <= 1 && <Slide m={it} active={k === i} onZoomed={setZoomed} onEscape={onClose} />}
            </div>
          ))}
        </div>
        {i > 0 && !zoomed && <button className="mv-nav l" aria-label="Previous" onClick={() => go(-1)}><Icon name="chevL" size={26} /></button>}
        {i < items.length - 1 && !zoomed && <button className="mv-nav r" aria-label="Next" onClick={() => go(1)}><Icon name="chevR" size={26} /></button>}
      </div>

      {m.payload?.text && <footer className={`mv-caption${chrome ? '' : ' hide'}`}><p>{m.payload.text}</p></footer>}
    </div>
  );
}
