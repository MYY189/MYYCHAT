import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Stroke, WbAction } from '../api/types';
import { uuid, saveBlob } from '../lib/util';
import { Icon, type IconName } from './Icon';

type Tool = Stroke['tool'];
const TOOLS: { id: Tool; icon: IconName; label: string }[] = [
  { id: 'pen', icon: 'pen', label: 'Pen' },
  { id: 'line', icon: 'line', label: 'Line' },
  { id: 'rect', icon: 'rect', label: 'Rectangle' },
  { id: 'ellipse', icon: 'ellipse', label: 'Ellipse' },
  { id: 'text', icon: 'text', label: 'Text' },
  { id: 'eraser', icon: 'eraser', label: 'Eraser' },
];
const COLORS = ['#111111', '#d62839', '#f08a24', '#1e8a4c', '#2467d1', '#7a3fc4'];
const WIDTHS = [2, 4, 8];
const BG = '#ffffff';

export function drawStroke(ctx: CanvasRenderingContext2D, s: Stroke, W: number, H: number) {
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = s.tool === 'eraser' ? s.width * 4 : s.width;
  ctx.strokeStyle = s.tool === 'eraser' ? BG : s.color;
  ctx.fillStyle = s.color;
  if ((s.tool === 'pen' || s.tool === 'eraser') && s.points?.length) {
    ctx.beginPath();
    const [x0, y0] = s.points[0];
    ctx.moveTo(x0 * W, y0 * H);
    if (s.points.length === 1) ctx.lineTo(x0 * W + 0.1, y0 * H);
    for (const [x, y] of s.points.slice(1)) ctx.lineTo(x * W, y * H);
    ctx.stroke();
  } else if (s.tool === 'line') {
    ctx.beginPath();
    ctx.moveTo((s.x ?? 0) * W, (s.y ?? 0) * H);
    ctx.lineTo((s.x2 ?? 0) * W, (s.y2 ?? 0) * H);
    ctx.stroke();
  } else if (s.tool === 'rect') {
    ctx.strokeRect((s.x ?? 0) * W, (s.y ?? 0) * H, (s.w ?? 0) * W, (s.h ?? 0) * H);
  } else if (s.tool === 'ellipse') {
    const w = (s.w ?? 0) * W;
    const h = (s.h ?? 0) * H;
    ctx.beginPath();
    ctx.ellipse((s.x ?? 0) * W + w / 2, (s.y ?? 0) * H + h / 2, Math.abs(w / 2), Math.abs(h / 2), 0, 0, Math.PI * 2);
    ctx.stroke();
  } else if (s.tool === 'text' && s.text) {
    ctx.font = `600 ${Math.max(10, (s.size ?? 0.03) * H)}px "Schibsted Grotesk", system-ui, sans-serif`;
    ctx.textBaseline = 'top';
    ctx.fillText(s.text, (s.x ?? 0) * W, (s.y ?? 0) * H);
  }
  ctx.restore();
}

interface Props {
  userId: number;
  /** Strokes of the shared board (owned by the parent so they survive closing the panel). */
  shared: Stroke[];
  /** Whether this user may change the shared board. */
  canEditShared: boolean;
  /** Called for every change made in Shared mode; the parent applies it locally and broadcasts it. */
  onShared: (action: WbAction, stroke?: Stroke, id?: string) => void;
  title?: string;
  /** Shows a back button that closes the board. */
  onBack?: () => void;
}

export function Whiteboard({ userId, shared, canEditShared, onShared, title = 'Whiteboard', onBack }: Props) {
  const [mode, setMode] = useState<'private' | 'shared'>('shared');
  const [priv, setPriv] = useState<Stroke[]>([]);
  const [tool, setTool] = useState<Tool>('pen');
  const [color, setColor] = useState(COLORS[0]);
  const [width, setWidth] = useState(4);
  const [draft, setDraft] = useState<Stroke | null>(null);
  const [textAt, setTextAt] = useState<{ x: number; y: number } | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const start = useRef<[number, number] | null>(null);
  const [size, setSize] = useState({ w: 600, h: 400 });

  const strokes = mode === 'shared' ? shared : priv;
  const editable = mode === 'private' || canEditShared;

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  const all = useMemo(() => (draft ? [...strokes, draft] : strokes), [strokes, draft]);

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.floor(size.w * dpr);
    c.height = Math.floor(size.h * dpr);
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, size.w, size.h);
    for (const s of all) drawStroke(ctx, s, size.w, size.h);
  }, [all, size]);

  const pos = (e: React.PointerEvent): [number, number] => {
    const r = canvas.current!.getBoundingClientRect();
    return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))];
  };

  const commit = useCallback(
    (s: Stroke) => {
      if (mode === 'private') setPriv((p) => [...p, s]);
      else onShared('add', s);
    },
    [mode, onShared],
  );

  const down = (e: React.PointerEvent) => {
    if (!editable) return;
    const [x, y] = pos(e);
    if (tool === 'text') {
      setTextAt({ x, y });
      return;
    }
    (e.target as Element).setPointerCapture(e.pointerId);
    start.current = [x, y];
    const base = { id: uuid(), user_id: userId, tool, color, width };
    if (tool === 'pen' || tool === 'eraser') setDraft({ ...base, points: [[x, y]] });
    else if (tool === 'line') setDraft({ ...base, x, y, x2: x, y2: y });
    else setDraft({ ...base, x, y, w: 0, h: 0 });
  };
  const move = (e: React.PointerEvent) => {
    if (!draft || !start.current) return;
    const [x, y] = pos(e);
    if (draft.tool === 'pen' || draft.tool === 'eraser') {
      const pts = draft.points ?? [];
      const last = pts[pts.length - 1];
      if (last && Math.hypot(last[0] - x, last[1] - y) < 0.002) return;
      setDraft({ ...draft, points: [...pts, [x, y]] });
    } else if (draft.tool === 'line') setDraft({ ...draft, x2: x, y2: y });
    else {
      const [sx, sy] = start.current;
      setDraft({ ...draft, x: Math.min(sx, x), y: Math.min(sy, y), w: Math.abs(x - sx), h: Math.abs(y - sy) });
    }
  };
  const up = () => {
    if (draft) commit(draft);
    setDraft(null);
    start.current = null;
  };

  const commitText = (text: string) => {
    const at = textAt;
    setTextAt(null);
    if (!at || !text.trim()) return;
    commit({ id: uuid(), user_id: userId, tool: 'text', color, width, x: at.x, y: at.y, text: text.trim(), size: 0.02 + width * 0.004 });
  };

  const undo = () => {
    const mine = [...strokes].reverse().find((s) => s.user_id === userId);
    if (!mine) return;
    if (mode === 'private') setPriv((p) => p.filter((s) => s.id !== mine.id));
    else if (canEditShared) onShared('remove', undefined, mine.id);
  };
  const clear = () => {
    if (mode === 'private') setPriv([]);
    else if (canEditShared) onShared('clear');
  };
  const exportPng = () => {
    const c = document.createElement('canvas');
    c.width = 1600;
    c.height = Math.round(1600 * (size.h / Math.max(1, size.w)));
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, c.width, c.height);
    for (const s of strokes) drawStroke(ctx, s, c.width, c.height);
    c.toBlob((b) => b && saveBlob(b, `whiteboard-${mode}.png`), 'image/png');
  };

  return (
    <div className="wb">
      <div className="wb-bar">
        {onBack && <button type="button" className="wb-back" aria-label="Back" title="Back" onClick={onBack}><Icon name="back" size={22} /></button>}
        <strong className="wb-title">{title}</strong>
        <div className="seg" role="group" aria-label="Whiteboard mode">
          <button type="button" className={mode === 'private' ? 'on' : ''} aria-pressed={mode === 'private'} onClick={() => setMode('private')} title="Only you see this board">Private</button>
          <button type="button" className={mode === 'shared' ? 'on' : ''} aria-pressed={mode === 'shared'} onClick={() => setMode('shared')} title="Everyone sees this board">Shared</button>
        </div>
      </div>
      <div className="wb-tools" role="toolbar" aria-label="Drawing tools">
        {TOOLS.map((t) => (
          <button key={t.id} type="button" className={`icon-btn ${tool === t.id ? 'on' : ''}`} aria-label={t.label} aria-pressed={tool === t.id} title={t.label} onClick={() => setTool(t.id)}>
            <Icon name={t.icon} />
          </button>
        ))}
        <span className="wb-sep" />
        {COLORS.map((c) => (
          <button key={c} type="button" className={`swatch ${color === c ? 'on' : ''}`} style={{ background: c }} aria-label={`Color ${c}`} aria-pressed={color === c} onClick={() => setColor(c)} />
        ))}
        <span className="wb-sep" />
        {WIDTHS.map((w) => (
          <button key={w} type="button" className={`icon-btn ${width === w ? 'on' : ''}`} aria-label={`Width ${w}`} aria-pressed={width === w} onClick={() => setWidth(w)}>
            <span className="wdot" style={{ width: w + 4, height: w + 4 }} />
          </button>
        ))}
        <span className="wb-sep" />
        <button type="button" className="icon-btn" aria-label="Undo my last stroke" title="Undo my last stroke" onClick={undo} disabled={!editable}><Icon name="undo" /></button>
        <button type="button" className="icon-btn" aria-label="Clear board" title="Clear board" onClick={clear} disabled={!editable}><Icon name="trash" /></button>
        <button type="button" className="icon-btn" aria-label="Export as PNG" title="Export as PNG" onClick={exportPng}><Icon name="download" /></button>
      </div>
      <div className="wb-canvas" ref={wrap}>
        <canvas ref={canvas} style={{ width: size.w, height: size.h, cursor: editable ? (tool === 'text' ? 'text' : 'crosshair') : 'not-allowed' }} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} aria-label="Whiteboard canvas" />
        {textAt && (
          <input
            className="wb-text"
            autoFocus
            style={{ left: textAt.x * size.w, top: textAt.y * size.h, color }}
            aria-label="Text to place on the board"
            onBlur={(e) => commitText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitText((e.target as HTMLInputElement).value);
              if (e.key === 'Escape') setTextAt(null);
            }}
          />
        )}
        {mode === 'shared' && !canEditShared && <div className="wb-note">Only the host can draw on this board. Switch to Private to sketch for yourself.</div>}
      </div>
    </div>
  );
}

/** Reducer-style helper shared by calls and meetings. */
export function applyWb(list: Stroke[], action: WbAction, stroke?: Stroke, id?: string): Stroke[] {
  if (action === 'clear') return [];
  if (action === 'add' && stroke) return list.some((s) => s.id === stroke.id) ? list : [...list, stroke].slice(-2000);
  if (action === 'remove' && id) return list.filter((s) => s.id !== id);
  return list;
}
