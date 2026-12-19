import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from './Icon';
import { saveBlob } from '../lib/util';
import {
  FILTERS, FULL, drawFrame, drawOverlays, exportImage, exportSupported, exportVideo, filterCss, initialState, outputSize, rotatedSize,
  type Crop, type EditState, type Overlay, type Stroke, type TextItem,
} from '../lib/mediaEdit';

export interface EditedMedia { blob: Blob; name: string; mime: string; w: number; h: number; duration?: number; caption: string; edited: boolean }
interface Props {
  file: File;
  onCancel: () => void;
  onDone: (m: EditedMedia) => void | Promise<void>;
  sendLabel?: string;
}
type Tool = 'trim' | 'crop' | 'filter' | 'text' | 'sticker' | 'draw';

const COLORS = ['#ffffff', '#111111', '#ff3b30', '#ff9500', '#ffd60a', '#34c759', '#0a84ff', '#bf5af2', '#ff2d92'];
const STICKERS = ['😀', '😂', '🥰', '😎', '🤩', '😭', '🔥', '❤️', '👍', '👏', '🎉', '✨', '💯', '🙏', '😮', '🤔', '😴', '🥳', '🌈', '⭐', '🍕', '☕', '🎵', '🚀', '🐶', '🐱', '🌸', '🏆', '💡', '📍'];
const ASPECTS: { id: string; label: string; r: number | null }[] = [
  { id: 'free', label: 'Free', r: null }, { id: '1', label: 'Square', r: 1 }, { id: '45', label: '4:5', r: 4 / 5 },
  { id: '34', label: '3:4', r: 3 / 4 }, { id: '169', label: '16:9', r: 16 / 9 }, { id: '916', label: '9:16', r: 9 / 16 },
];
const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}.${Math.floor((s % 1) * 10)}`;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

export function MediaEditor({ file, onCancel, onDone, sendLabel = 'Send' }: Props) {
  const isVideo = file.type.startsWith('video/');
  const [url, setUrl] = useState('');
  useEffect(() => {
    // created in an effect (not useMemo) so React StrictMode's mount/unmount/mount cannot leave us with a revoked URL
    const u = URL.createObjectURL(file);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);

  const [src, setSrc] = useState<{ el: HTMLImageElement | HTMLVideoElement; w: number; h: number } | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [st, setSt] = useState<EditState>(initialState);
  const hist = useRef<EditState[]>([]);
  const [histLen, setHistLen] = useState(0);
  const stRef = useRef(st);
  stRef.current = st;
  const [tool, setTool] = useState<Tool>(isVideo ? 'trim' : 'filter');
  const [sel, setSel] = useState<number | null>(null);
  const [color, setColor] = useState('#ffffff');
  const [pen, setPen] = useState(0.012);
  const [aspect, setAspect] = useState('free');
  const [caption, setCaption] = useState('');
  const [trim, setTrim] = useState({ start: 0, end: 0 });
  const [dur, setDur] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [now, setNow] = useState(0);
  const [thumbs, setThumbs] = useState<string[]>([]);
  const [busy, setBusy] = useState<null | { label: string; p: number }>(null);
  const cancelRef = useRef({ cancelled: false });
  const canvas = useRef<HTMLCanvasElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const [wrapW, setWrapW] = useState(300);
  const nextId = useRef(1);
  const trimRef = useRef(trim);
  trimRef.current = trim;

  // ---- load the source ----
  useEffect(() => {
    if (!url) return;
    let dead = false;
    if (isVideo) {
      const v = document.createElement('video');
      v.src = url;
      v.playsInline = true;
      v.preload = 'auto';
      v.loop = false;
      v.onloadedmetadata = () => {
        if (dead) return;
        if (!v.videoWidth) return setLoadErr('This video format cannot be edited in your browser. You can still send the original.');
        setDur(v.duration);
        setTrim({ start: 0, end: v.duration });
        setSrc({ el: v, w: v.videoWidth, h: v.videoHeight });
      };
      v.onerror = () => !dead && setLoadErr('This video format cannot be edited in your browser. You can still send the original.');
      v.onplay = () => setPlaying(true);
      v.onpause = () => setPlaying(false);
      return () => { dead = true; v.pause(); v.removeAttribute('src'); };
    }
    const im = new Image();
    im.onload = () => !dead && setSrc({ el: im, w: im.naturalWidth, h: im.naturalHeight });
    im.onerror = () => !dead && setLoadErr('This image cannot be opened.');
    im.src = url;
    return () => { dead = true; };
  }, [isVideo, url]);

  // ---- film strip for trimming ----
  useEffect(() => {
    if (!isVideo || !src || !dur || !url) return;
    let dead = false;
    const v = document.createElement('video');
    v.src = url;
    v.muted = true;
    v.preload = 'auto';
    const c = document.createElement('canvas');
    c.width = 96;
    c.height = Math.round((96 * src.h) / src.w);
    const out: string[] = [];
    const N = 10;
    const step = async () => {
      await new Promise<void>((r) => { v.onloadeddata = () => r(); });
      for (let i = 0; i < N && !dead; i++) {
        v.currentTime = Math.min(dur - 0.05, (dur * (i + 0.5)) / N);
        await new Promise<void>((r) => { v.onseeked = () => r(); });
        c.getContext('2d')!.drawImage(v, 0, 0, c.width, c.height);
        out.push(c.toDataURL('image/jpeg', 0.5));
        if (!dead) setThumbs([...out]);
      }
    };
    void step().catch(() => {});
    return () => { dead = true; v.removeAttribute('src'); };
  }, [isVideo, src, dur, url]);

  // ---- layout ----
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWrapW(el.clientWidth || 300));
    ro.observe(el);
    setWrapW(el.clientWidth || 300);
    return () => ro.disconnect();
  }, [src]);

  const viewCrop: Crop = tool === 'crop' ? FULL : st.crop;
  const dims = useMemo((): [number, number] => {
    if (!src) return [16, 9];
    return outputSize(src.w, src.h, { ...st, crop: viewCrop }, 1080);
  }, [src, st, viewCrop]);

  // ---- draw loop ----
  useEffect(() => {
    if (!src) return;
    let raf = 0;
    let stop = false;
    const draw = () => {
      const c = canvas.current;
      if (!c || stop) return;
      const ctx = c.getContext('2d');
      if (!ctx) return;
      const [W, H] = dims;
      if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
      if (isVideo) {
        const v = src.el as HTMLVideoElement;
        const t = trimRef.current;
        if (!v.paused && v.currentTime >= t.end - 0.02) { v.currentTime = t.start; }
        setNow(v.currentTime);
      }
      drawFrame(ctx, src.el, src.w, src.h, stRef.current, W, H, { crop: viewCrop, overlays: false });
      if (tool !== 'crop') drawOverlays(ctx, { ...stRef.current, items: [] }, W, H);
      if (isVideo || true) raf = requestAnimationFrame(draw);
    };
    draw();
    return () => { stop = true; cancelAnimationFrame(raf); };
  }, [src, dims, viewCrop, tool, isVideo]);

  // keep the audio and playhead sensible when trim handles move
  useEffect(() => {
    if (!isVideo || !src) return;
    const v = src.el as HTMLVideoElement;
    if (v.currentTime < trim.start || v.currentTime > trim.end) v.currentTime = trim.start;
  }, [trim, isVideo, src]);

  // ---- state helpers ----
  const commit = useCallback((next: EditState) => {
    hist.current.push(stRef.current);
    if (hist.current.length > 60) hist.current.shift();
    setHistLen(hist.current.length);
    setSt(next);
  }, []);
  const undo = () => {
    const p = hist.current.pop();
    if (p) { setSt(p); setHistLen(hist.current.length); setSel(null); }
  };
  const patchItem = (id: number, patch: Partial<TextItem> & Partial<Overlay>, record = true) => {
    const next = { ...stRef.current, items: stRef.current.items.map((i) => (i.id === id ? ({ ...i, ...patch } as Overlay) : i)) };
    if (record) commit(next); else setSt(next);
  };
  const selItem = st.items.find((i) => i.id === sel) ?? null;

  const addText = () => {
    const it: TextItem = { id: nextId.current++, kind: 'text', text: 'Tap to edit', color, size: 0.07, x: 0.5, y: 0.5, bg: false };
    commit({ ...st, items: [...st.items, it] });
    setSel(it.id);
  };
  const addSticker = (e: string) => {
    const id = nextId.current++;
    commit({ ...st, items: [...st.items, { id, kind: 'sticker', emoji: e, size: 0.16, x: 0.5, y: 0.5 }] });
    setSel(id);
  };
  const rotate = () => {
    commit({ ...st, rot: (((st.rot + 90) % 360) as EditState['rot']), crop: { ...FULL } });
    setAspect('free');
  };

  // ---- overlay dragging ----
  const dragItem = useRef<{ id: number; sx: number; sy: number; ox: number; oy: number; before: EditState } | null>(null);
  const onItemDown = (e: React.PointerEvent, it: Overlay) => {
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setSel(it.id);
    dragItem.current = { id: it.id, sx: e.clientX, sy: e.clientY, ox: it.x, oy: it.y, before: stRef.current };
  };
  const onItemMove = (e: React.PointerEvent) => {
    const d = dragItem.current;
    const r = wrap.current?.getBoundingClientRect();
    if (!d || !r) return;
    patchItem(d.id, { x: clamp(d.ox + (e.clientX - d.sx) / r.width, 0, 1), y: clamp(d.oy + (e.clientY - d.sy) / r.height, 0, 1) }, false);
  };
  const onItemUp = () => {
    const d = dragItem.current;
    dragItem.current = null;
    if (d && (stRef.current.items.find((i) => i.id === d.id)?.x !== d.ox || stRef.current.items.find((i) => i.id === d.id)?.y !== d.oy)) {
      hist.current.push(d.before);
      setHistLen(hist.current.length);
    }
  };

  // ---- drawing ----
  const stroke = useRef<Stroke | null>(null);
  const penDown = (e: React.PointerEvent) => {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const r = wrap.current!.getBoundingClientRect();
    stroke.current = { color, width: pen, pts: [[(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]] };
    hist.current.push(stRef.current);
    setHistLen(hist.current.length);
    setSt({ ...stRef.current, strokes: [...stRef.current.strokes, stroke.current] });
  };
  const penMove = (e: React.PointerEvent) => {
    const s = stroke.current;
    if (!s) return;
    const r = wrap.current!.getBoundingClientRect();
    s.pts = [...s.pts, [clamp((e.clientX - r.left) / r.width, 0, 1), clamp((e.clientY - r.top) / r.height, 0, 1)]];
    setSt({ ...stRef.current, strokes: [...stRef.current.strokes.slice(0, -1), { ...s }] });
  };

  // ---- crop box ----
  const cropDrag = useRef<{ mode: string; sx: number; sy: number; start: Crop } | null>(null);
  const aspectR = ASPECTS.find((a) => a.id === aspect)?.r ?? null;
  const setAspectPreset = (id: string) => {
    setAspect(id);
    const r = ASPECTS.find((a) => a.id === id)?.r ?? null;
    if (!r || !src) return commit({ ...st, crop: { ...FULL } });
    const [rw, rh] = rotatedSize(src.w, src.h, st.rot);
    let w = 1, h = (rw * 1) / r / rh; // fractions: width fraction 1 => pixel width rw
    if (h > 1) { h = 1; w = (rh * r) / rw; }
    commit({ ...st, crop: { x: (1 - w) / 2, y: (1 - h) / 2, w, h } });
  };
  const cropDown = (e: React.PointerEvent, mode: string) => {
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    cropDrag.current = { mode, sx: e.clientX, sy: e.clientY, start: stRef.current.crop };
    hist.current.push(stRef.current);
    setHistLen(hist.current.length);
  };
  const cropMove = (e: React.PointerEvent) => {
    const d = cropDrag.current;
    const r = wrap.current?.getBoundingClientRect();
    if (!d || !r || !src) return;
    const dx = (e.clientX - d.sx) / r.width, dy = (e.clientY - d.sy) / r.height;
    const MIN = 0.08;
    let { x, y, w, h } = d.start;
    if (d.mode === 'move') {
      x = clamp(x + dx, 0, 1 - w);
      y = clamp(y + dy, 0, 1 - h);
    } else {
      const [rw, rh] = rotatedSize(src.w, src.h, st.rot);
      if (d.mode.includes('w')) { const nx = clamp(x + dx, 0, x + w - MIN); w += x - nx; x = nx; }
      if (d.mode.includes('e')) w = clamp(w + dx, MIN, 1 - x);
      if (d.mode.includes('n')) { const ny = clamp(y + dy, 0, y + h - MIN); h += y - ny; y = ny; }
      if (d.mode.includes('s')) h = clamp(h + dy, MIN, 1 - y);
      if (aspectR) {
        const nh = (w * rw) / aspectR / rh;
        if (d.mode.includes('n')) y += h - nh;
        h = nh;
        if (y < 0 || y + h > 1) { setSt({ ...stRef.current, crop: d.start }); return; }
      }
    }
    setSt({ ...stRef.current, crop: { x, y, w, h } });
  };
  const cropUp = () => { cropDrag.current = null; };

  // ---- video controls ----
  const vid = isVideo && src ? (src.el as HTMLVideoElement) : null;
  const togglePlay = () => {
    if (!vid) return;
    if (vid.paused) {
      if (vid.currentTime >= trim.end - 0.05 || vid.currentTime < trim.start) vid.currentTime = trim.start;
      void vid.play();
    } else vid.pause();
  };
  const strip = useRef<HTMLDivElement>(null);
  const handleDrag = useRef<'start' | 'end' | 'head' | null>(null);
  const stripMove = (e: React.PointerEvent) => {
    if (!handleDrag.current || !strip.current || !dur) return;
    const r = strip.current.getBoundingClientRect();
    const t = clamp(((e.clientX - r.left) / r.width) * dur, 0, dur);
    if (handleDrag.current === 'start') setTrim((x) => ({ ...x, start: Math.min(t, x.end - 0.5) }));
    else if (handleDrag.current === 'end') setTrim((x) => ({ ...x, end: Math.max(t, x.start + 0.5) }));
    else if (vid) vid.currentTime = clamp(t, trim.start, trim.end);
  };
  const stripDown = (e: React.PointerEvent, h: 'start' | 'end' | 'head') => {
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    handleDrag.current = h;
    if (h !== 'head') vid?.pause();
  };

  // ---- finish ----
  const pristine = st.rot === 0 && st.filter === 'none' && !st.items.length && !st.strokes.length && st.crop.w === 1 && st.crop.h === 1 && st.crop.x === 0 && st.crop.y === 0 &&
    (!isVideo || (trim.start < 0.05 && trim.end > dur - 0.05));

  const render = async (): Promise<EditedMedia | null> => {
    if (!src) return null;
    if (!isVideo) {
      const r = await exportImage(src.el, src.w, src.h, st);
      return { blob: r.blob, name: file.name.replace(/\.[^.]+$/, '') + '-edited.jpg', mime: 'image/jpeg', w: r.w, h: r.h, caption, edited: true };
    }
    cancelRef.current = { cancelled: false };
    vid?.pause();
    setBusy({ label: 'Rendering your video', p: 0 });
    try {
      const r = await exportVideo({ url, srcW: src.w, srcH: src.h, st, start: trim.start, end: trim.end, onProgress: (p) => setBusy({ label: 'Rendering your video', p }), signal: cancelRef.current });
      const ext = r.mime.includes('mp4') ? 'mp4' : 'webm';
      return { blob: r.blob, name: file.name.replace(/\.[^.]+$/, '') + `-edited.${ext}`, mime: r.mime, w: r.w, h: r.h, duration: r.duration, caption, edited: true };
    } finally {
      setBusy(null);
    }
  };
  const [err, setErr] = useState<string | null>(null);
  const send = async () => {
    setErr(null);
    try {
      if (pristine || (loadErr && !src)) {
        await onDone({ blob: file, name: file.name, mime: file.type, w: src?.w ?? 0, h: src?.h ?? 0, duration: isVideo ? dur : undefined, caption, edited: false });
        return;
      }
      const out = await render();
      if (out) await onDone(out);
    } catch (e) {
      if ((e as Error).message !== 'cancelled') setErr((e as Error).message);
    }
  };
  const save = async () => {
    setErr(null);
    try {
      const out = pristine ? { blob: file as Blob, name: file.name } : await render();
      if (out) saveBlob(out.blob, out.name);
    } catch (e) {
      if ((e as Error).message !== 'cancelled') setErr((e as Error).message);
    }
  };

  // ---- keyboard ----
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (busy) return;
      const inField = e.target instanceof HTMLElement && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName);
      if (e.key === 'Escape') onCancel();
      else if ((e.key === 'Delete' || e.key === 'Backspace') && sel != null && !inField) { commit({ ...stRef.current, items: stRef.current.items.filter((i) => i.id !== sel) }); setSel(null); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });

  const tabs: { id: Tool; label: string; icon: string }[] = [
    ...(isVideo ? [{ id: 'trim' as Tool, label: 'Trim', icon: 'scissors' }] : []),
    { id: 'crop', label: 'Crop', icon: 'crop' }, { id: 'filter', label: 'Filters', icon: 'sliders' },
    { id: 'text', label: 'Text', icon: 'text' }, { id: 'sticker', label: 'Stickers', icon: 'smile' }, { id: 'draw', label: 'Draw', icon: 'pen' },
  ];
  const c = st.crop;
  const [pw, ph] = dims;

  return (
    <div className="ed" role="dialog" aria-modal="true" aria-label={isVideo ? 'Video editor' : 'Photo editor'}>
      <header className="ed-top">
        <button className="icon-btn ed-ib" aria-label="Close editor" onClick={onCancel}><Icon name="close" /></button>
        <span className="ed-title">{isVideo ? 'Edit video' : 'Edit photo'}</span>
        <button className="icon-btn ed-ib" aria-label="Undo" title="Undo" disabled={!histLen} onClick={undo}><Icon name="undo" /></button>
        <button className="icon-btn ed-ib" aria-label="Save to device" title="Save to device" disabled={!src || !!busy} onClick={() => void save()}><Icon name="download" /></button>
      </header>

      <div className="ed-stage" onPointerDown={() => setSel(null)}>
        {loadErr && <div className="ed-msg"><Icon name="ban" size={28} /><p>{loadErr}</p></div>}
        {!src && !loadErr && <div className="ed-msg"><div className="vp-spin" style={{ position: 'static' }} /></div>}
        {src && (
          <div ref={wrap} className="ed-wrap" style={{ aspectRatio: `${pw} / ${ph}`, ['--ar' as string]: pw / ph }}>
            <canvas ref={canvas} className="ed-canvas" aria-label="Preview" />
            {tool !== 'crop' && st.items.map((it) => (
              <div
                key={it.id}
                className={`ed-item${sel === it.id ? ' sel' : ''}${it.kind === 'text' && it.bg ? ' bg' : ''}${it.kind === 'text' && it.bg && it.color !== '#ffffff' ? ' bg-light' : ''}`}
                style={{ left: `${it.x * 100}%`, top: `${it.y * 100}%`, fontSize: it.size * wrapW, color: it.kind === 'text' ? (it.bg && it.color !== '#ffffff' ? '#111' : it.color) : undefined, pointerEvents: tool === 'draw' ? 'none' : 'auto' }}
                onPointerDown={(e) => onItemDown(e, it)}
                onPointerMove={onItemMove}
                onPointerUp={onItemUp}
                onPointerCancel={onItemUp}
                role="button"
                tabIndex={0}
                aria-label={it.kind === 'text' ? `Text: ${it.text}` : `Sticker ${it.emoji}`}
              >
                {it.kind === 'text' ? it.text : it.emoji}
              </div>
            ))}
            {tool === 'draw' && <div className="ed-draw" onPointerDown={penDown} onPointerMove={penMove} onPointerUp={() => { stroke.current = null; }} onPointerCancel={() => { stroke.current = null; }} />}
            {tool === 'crop' && (
              <div className="ed-crop" onPointerMove={cropMove} onPointerUp={cropUp} onPointerCancel={cropUp}>
                <div className="ed-crop-box" style={{ left: `${c.x * 100}%`, top: `${c.y * 100}%`, width: `${c.w * 100}%`, height: `${c.h * 100}%` }} onPointerDown={(e) => cropDown(e, 'move')}>
                  <i className="grid-h" /><i className="grid-h b" /><i className="grid-v" /><i className="grid-v b" />
                  {['nw', 'ne', 'sw', 'se'].map((m) => <b key={m} className={`h ${m}`} onPointerDown={(e) => cropDown(e, m)} aria-label={`Resize ${m}`} />)}
                  {!aspectR && ['n', 's', 'e', 'w'].map((m) => <b key={m} className={`h ${m}`} onPointerDown={(e) => cropDown(e, m)} aria-label={`Resize ${m}`} />)}
                </div>
              </div>
            )}
          </div>
        )}
        {busy && (
          <div className="ed-busy" role="status">
            <div className="ed-ring" style={{ ['--p' as string]: `${Math.round(busy.p * 100)}%` }}><b>{Math.round(busy.p * 100)}%</b></div>
            <p>{busy.label}</p>
            <small>This takes about as long as the clip. Keep this tab open.</small>
            <button className="btn btn-sm" onClick={() => { cancelRef.current.cancelled = true; }}>Cancel</button>
          </div>
        )}
      </div>

      {isVideo && src && (
        <div className="ed-time" style={{ display: tool === 'trim' || true ? 'flex' : 'none' }}>
          <button className="icon-btn ed-ib" aria-label={playing ? 'Pause' : 'Play'} onClick={togglePlay}><Icon name={playing ? 'pause' : 'play'} filled /></button>
          <div
            ref={strip}
            className="ed-strip"
            onPointerMove={stripMove}
            onPointerUp={() => { handleDrag.current = null; }}
            onPointerCancel={() => { handleDrag.current = null; }}
            onPointerDown={(e) => { stripDown(e, 'head'); stripMove(e); }}
          >
            <div className="ed-frames">{thumbs.map((t, i) => <img key={i} src={t} alt="" draggable={false} />)}</div>
            <div className="ed-dim" style={{ left: 0, width: `${(trim.start / dur) * 100}%` }} />
            <div className="ed-dim" style={{ right: 0, width: `${(1 - trim.end / dur) * 100}%` }} />
            <div className="ed-sel" style={{ left: `${(trim.start / dur) * 100}%`, width: `${((trim.end - trim.start) / dur) * 100}%` }} />
            <button type="button" className="ed-handle l" aria-label="Trim start" role="slider" aria-valuemin={0} aria-valuemax={Math.round(dur)} aria-valuenow={Math.round(trim.start * 10) / 10} style={{ left: `${(trim.start / dur) * 100}%` }}
              onPointerDown={(e) => stripDown(e, 'start')}
              onKeyDown={(e) => { if (e.key === 'ArrowLeft') setTrim((x) => ({ ...x, start: Math.max(0, x.start - 0.1) })); if (e.key === 'ArrowRight') setTrim((x) => ({ ...x, start: Math.min(x.end - 0.5, x.start + 0.1) })); }} />
            <button type="button" className="ed-handle r" aria-label="Trim end" role="slider" aria-valuemin={0} aria-valuemax={Math.round(dur)} aria-valuenow={Math.round(trim.end * 10) / 10} style={{ left: `${(trim.end / dur) * 100}%` }}
              onPointerDown={(e) => stripDown(e, 'end')}
              onKeyDown={(e) => { if (e.key === 'ArrowLeft') setTrim((x) => ({ ...x, end: Math.max(x.start + 0.5, x.end - 0.1) })); if (e.key === 'ArrowRight') setTrim((x) => ({ ...x, end: Math.min(dur, x.end + 0.1) })); }} />
            <i className="ed-head" style={{ left: `${(clamp(now, 0, dur) / dur) * 100}%` }} />
          </div>
          <span className="ed-len" aria-live="polite">{fmt(trim.end - trim.start)}</span>
        </div>
      )}

      <div className="ed-panel">
        {tool === 'trim' && <p className="ed-hint">Drag the gold handles to keep just the part you want. Selected: {fmt(trim.start)} to {fmt(trim.end)}.</p>}
        {tool === 'crop' && (
          <div className="ed-row">
            <button className="ed-chip" onClick={rotate}><Icon name="rotate" size={18} /> Rotate 90°</button>
            {ASPECTS.map((a) => <button key={a.id} className={`ed-chip${aspect === a.id ? ' on' : ''}`} aria-pressed={aspect === a.id} onClick={() => setAspectPreset(a.id)}>{a.label}</button>)}
          </div>
        )}
        {tool === 'filter' && src && (
          <div className="ed-row scroll">
            {FILTERS.map((f) => (
              <button key={f.id} className={`ed-filter${st.filter === f.id ? ' on' : ''}`} aria-pressed={st.filter === f.id} onClick={() => commit({ ...st, filter: f.id })}>
                <FilterThumb src={src} css={f.css} />
                <span>{f.label}</span>
              </button>
            ))}
          </div>
        )}
        {tool === 'text' && (
          <div className="ed-col">
            <div className="ed-row">
              <button className="ed-chip on" onClick={addText}><Icon name="plus" size={16} /> Add text</button>
              {selItem?.kind === 'text' && (
                <>
                  <button className={`ed-chip${selItem.bg ? ' on' : ''}`} aria-pressed={selItem.bg} onClick={() => patchItem(selItem.id, { bg: !selItem.bg })}>Background</button>
                  <button className="ed-chip" aria-label="Delete text" onClick={() => { commit({ ...st, items: st.items.filter((i) => i.id !== selItem.id) }); setSel(null); }}><Icon name="trash" size={16} /></button>
                </>
              )}
            </div>
            {selItem?.kind === 'text' ? (
              <>
                <textarea className="ed-input" aria-label="Text" rows={2} maxLength={120} value={selItem.text} onFocus={(e) => e.target.select()} onChange={(e) => patchItem(selItem.id, { text: e.target.value || ' ' }, false)} onBlur={() => { hist.current.push(stRef.current); setHistLen(hist.current.length); }} />
                <div className="ed-row"><Swatches value={selItem.color} onPick={(v) => patchItem(selItem.id, { color: v })} /></div>
                <label className="ed-slide">Size <input type="range" min={0.03} max={0.2} step={0.005} value={selItem.size} onChange={(e) => patchItem(selItem.id, { size: Number(e.target.value) }, false)} /></label>
              </>
            ) : <p className="ed-hint">Add text, then drag it where you want it.</p>}
          </div>
        )}
        {tool === 'sticker' && (
          <div className="ed-col">
            <div className="ed-stickers">{STICKERS.map((s) => <button key={s} aria-label={`Add ${s}`} onClick={() => addSticker(s)}>{s}</button>)}</div>
            {selItem?.kind === 'sticker' && (
              <div className="ed-row">
                <label className="ed-slide">Size <input type="range" min={0.06} max={0.5} step={0.01} value={selItem.size} onChange={(e) => patchItem(selItem.id, { size: Number(e.target.value) }, false)} /></label>
                <button className="ed-chip" aria-label="Delete sticker" onClick={() => { commit({ ...st, items: st.items.filter((i) => i.id !== selItem.id) }); setSel(null); }}><Icon name="trash" size={16} /></button>
              </div>
            )}
          </div>
        )}
        {tool === 'draw' && (
          <div className="ed-col">
            <div className="ed-row"><Swatches value={color} onPick={setColor} />
              <button className="ed-chip" disabled={!st.strokes.length} onClick={() => commit({ ...st, strokes: [] })}>Clear</button></div>
            <label className="ed-slide">Brush <input type="range" min={0.004} max={0.05} step={0.002} value={pen} onChange={(e) => setPen(Number(e.target.value))} /></label>
          </div>
        )}
      </div>

      <nav className="ed-tabs" aria-label="Editing tools">
        {tabs.map((t) => (
          <button key={t.id} className={tool === t.id ? 'on' : ''} aria-pressed={tool === t.id} onClick={() => { setTool(t.id); if (t.id !== 'text' && t.id !== 'sticker') setSel(null); }}>
            <Icon name={t.icon as never} size={22} /><span>{t.label}</span>
          </button>
        ))}
      </nav>

      <footer className="ed-send">
        <input value={caption} onChange={(e) => setCaption(e.target.value)} placeholder="Add a caption…" aria-label="Caption" maxLength={500} onKeyDown={(e) => { if (e.key === 'Enter') void send(); }} />
        <button className="ed-go" aria-label={sendLabel} disabled={(!src && !loadErr) || !!busy} onClick={() => void send()}><Icon name="send" size={22} /></button>
      </footer>
      {err && <p className="ed-err" role="alert">{err}</p>}
      {isVideo && !exportSupported() && <p className="ed-err">Your browser can't re-encode video, so edits to video can't be exported. The original will be sent.</p>}
    </div>
  );
}

function Swatches({ value, onPick }: { value: string; onPick: (v: string) => void }) {
  return (
    <div className="ed-swatches" role="radiogroup" aria-label="Colour">
      {COLORS.map((c) => <button key={c} role="radio" aria-checked={value === c} aria-label={c} className={value === c ? 'on' : ''} style={{ background: c }} onClick={() => onPick(c)} />)}
    </div>
  );
}

function FilterThumb({ src, css }: { src: { el: HTMLImageElement | HTMLVideoElement; w: number; h: number }; css: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    const ctx = c?.getContext('2d');
    if (!c || !ctx) return;
    const draw = () => {
      try {
        ctx.filter = css;
        const s = Math.max(c.width / src.w, c.height / src.h);
        ctx.drawImage(src.el, (c.width - src.w * s) / 2, (c.height - src.h * s) / 2, src.w * s, src.h * s);
        ctx.filter = 'none';
      } catch { /* not ready */ }
    };
    draw();
    const t = window.setTimeout(draw, 400);
    return () => window.clearTimeout(t);
  }, [src, css]);
  return <canvas ref={ref} width={64} height={64} aria-hidden="true" />;
}
void filterCss;
