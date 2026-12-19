// Rendering + export pipeline for the photo / video editor. One draw function feeds both the live preview and the export,
// so what you see is what you send.

export type Rot = 0 | 90 | 180 | 270;
export interface Crop { x: number; y: number; w: number; h: number } // fractions of the rotated source
export interface TextItem { id: number; kind: 'text'; text: string; color: string; size: number; x: number; y: number; bg: boolean }
export interface StickerItem { id: number; kind: 'sticker'; emoji: string; size: number; x: number; y: number }
export type Overlay = TextItem | StickerItem;
export interface Stroke { color: string; width: number; pts: [number, number][] } // width + points as fractions of output width
export interface EditState {
  rot: Rot;
  crop: Crop;
  filter: string;
  items: Overlay[];
  strokes: Stroke[];
}
export const FULL: Crop = { x: 0, y: 0, w: 1, h: 1 };
export const initialState = (): EditState => ({ rot: 0, crop: { ...FULL }, filter: 'none', items: [], strokes: [] });

export const FILTERS: { id: string; label: string; css: string }[] = [
  { id: 'none', label: 'Original', css: 'none' },
  { id: 'vivid', label: 'Vivid', css: 'saturate(1.5) contrast(1.1)' },
  { id: 'warm', label: 'Warm', css: 'sepia(0.3) saturate(1.3) hue-rotate(-10deg) brightness(1.05)' },
  { id: 'cool', label: 'Cool', css: 'saturate(1.1) hue-rotate(15deg) brightness(1.02) contrast(1.05)' },
  { id: 'mono', label: 'Mono', css: 'grayscale(1) contrast(1.1)' },
  { id: 'noir', label: 'Noir', css: 'grayscale(1) contrast(1.5) brightness(0.9)' },
  { id: 'fade', label: 'Fade', css: 'contrast(0.85) brightness(1.1) saturate(0.8)' },
  { id: 'retro', label: 'Retro', css: 'sepia(0.7) contrast(1.1) saturate(1.2)' },
  { id: 'drama', label: 'Drama', css: 'contrast(1.4) saturate(1.2) brightness(0.92)' },
];
export const filterCss = (id: string) => FILTERS.find((f) => f.id === id)?.css ?? 'none';

export const rotatedSize = (w: number, h: number, rot: Rot): [number, number] => (rot % 180 ? [h, w] : [w, h]);

/** Pixel size of the output for a given source size, state and longest-side cap. */
export function outputSize(srcW: number, srcH: number, st: EditState, maxSide: number): [number, number] {
  const [rw, rh] = rotatedSize(srcW, srcH, st.rot);
  const cw = rw * st.crop.w, ch = rh * st.crop.h;
  const s = Math.min(1, maxSide / Math.max(cw, ch));
  return [Math.max(2, Math.round((cw * s) / 2) * 2), Math.max(2, Math.round((ch * s) / 2) * 2)];
}

export function drawOverlays(ctx: CanvasRenderingContext2D, st: EditState, W: number, H: number, hideId?: number) {
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const s of st.strokes) {
    if (!s.pts.length) continue;
    ctx.strokeStyle = s.color;
    ctx.fillStyle = s.color;
    ctx.lineWidth = Math.max(1, s.width * W);
    ctx.beginPath();
    s.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x * W, y * H) : ctx.moveTo(x * W, y * H)));
    if (s.pts.length === 1) {
      ctx.arc(s.pts[0][0] * W, s.pts[0][1] * H, ctx.lineWidth / 2, 0, Math.PI * 2);
      ctx.fill();
    } else ctx.stroke();
  }
  for (const it of st.items) {
    if (it.id === hideId) continue;
    const px = it.size * W;
    ctx.font = it.kind === 'text' ? `700 ${px}px Inter, system-ui, sans-serif` : `${px}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const cx = it.x * W, cy = it.y * H;
    if (it.kind === 'sticker') {
      ctx.fillText(it.emoji, cx, cy);
      continue;
    }
    const lines = it.text.split('\n');
    const lh = px * 1.2;
    const y0 = cy - ((lines.length - 1) * lh) / 2;
    if (it.bg) {
      const wmax = Math.max(...lines.map((l) => ctx.measureText(l).width));
      ctx.fillStyle = it.color === '#ffffff' ? 'rgba(0,0,0,0.6)' : '#ffffff';
      const pad = px * 0.35, r = px * 0.3;
      const bx = cx - wmax / 2 - pad, by = cy - (lines.length * lh) / 2 - pad / 2, bw = wmax + pad * 2, bh = lines.length * lh + pad;
      ctx.beginPath();
      ctx.roundRect(bx, by, bw, bh, r);
      ctx.fill();
      ctx.fillStyle = it.color === '#ffffff' ? '#ffffff' : '#111111';
    } else {
      ctx.fillStyle = it.color;
      ctx.shadowColor = 'rgba(0,0,0,0.55)';
      ctx.shadowBlur = px * 0.18;
    }
    lines.forEach((l, i) => ctx.fillText(l, cx, y0 + i * lh));
    ctx.shadowBlur = 0;
  }
  ctx.restore();
}

/** Draws source (rotated, cropped, filtered) and all overlays into a W x H canvas. */
export function drawFrame(
  ctx: CanvasRenderingContext2D,
  src: CanvasImageSource,
  srcW: number,
  srcH: number,
  st: EditState,
  W: number,
  H: number,
  opts: { crop?: Crop; overlays?: boolean; hideId?: number } = {},
) {
  const crop = opts.crop ?? st.crop;
  const [rw, rh] = rotatedSize(srcW, srcH, st.rot);
  const s = W / (rw * crop.w);
  const cx = crop.x * rw, cy = crop.y * rh;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);
  const m = st.rot === 0 ? [1, 0, 0, 1, 0, 0] : st.rot === 90 ? [0, 1, -1, 0, srcH, 0] : st.rot === 180 ? [-1, 0, 0, -1, srcW, srcH] : [0, -1, 1, 0, 0, srcW];
  ctx.setTransform(m[0] * s, m[1] * s, m[2] * s, m[3] * s, (m[4] - cx) * s, (m[5] - cy) * s);
  ctx.filter = filterCss(st.filter);
  ctx.drawImage(src, 0, 0, srcW, srcH);
  ctx.filter = 'none';
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (opts.overlays !== false) drawOverlays(ctx, st, W, H, opts.hideId);
}

const MIMES = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
export const pickRecorderMime = (): string => (typeof MediaRecorder === 'undefined' ? '' : MIMES.find((m) => MediaRecorder.isTypeSupported(m)) ?? '');
export const exportSupported = () => typeof MediaRecorder !== 'undefined' && typeof HTMLCanvasElement.prototype.captureStream === 'function';

export const MAX_BYTES = 24 * 1024 * 1024;

export interface ExportVideoOpts {
  url: string;
  srcW: number;
  srcH: number;
  st: EditState;
  start: number;
  end: number;
  onProgress: (f: number) => void;
  signal: { cancelled: boolean };
}

/** Plays the trimmed part of the video through a canvas and records it. Takes as long as the clip itself. */
export async function exportVideo(o: ExportVideoOpts): Promise<{ blob: Blob; mime: string; w: number; h: number; duration: number }> {
  const mime = pickRecorderMime();
  if (!mime || !exportSupported()) throw new Error('Video export is not supported in this browser.');
  const [W, H] = outputSize(o.srcW, o.srcH, o.st, 720);
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d', { alpha: false })!;
  const v = document.createElement('video');
  v.src = o.url;
  v.playsInline = true;
  v.preload = 'auto';
  await new Promise<void>((res, rej) => {
    v.onloadedmetadata = () => res();
    v.onerror = () => rej(new Error('Could not read this video.'));
  });
  v.currentTime = o.start;
  await new Promise<void>((res) => { v.onseeked = () => res(); });
  const stream = canvas.captureStream(30);
  let actx: AudioContext | null = null;
  try {
    actx = new AudioContext();
    const dest = actx.createMediaStreamDestination();
    actx.createMediaElementSource(v).connect(dest); // not connected to speakers, so the export is silent for the user
    dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
  } catch {
    /* video without audio support: continue silent */
  }
  const dur = Math.max(0.2, o.end - o.start);
  const bps = Math.max(300_000, Math.min(2_500_000, Math.floor((MAX_BYTES * 8 * 0.85) / dur) - 128_000));
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: bps, audioBitsPerSecond: 96_000 });
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const stopped = new Promise<void>((res) => { rec.onstop = () => res(); });
  drawFrame(ctx, v, o.srcW, o.srcH, o.st, W, H);
  rec.start(500);
  await actx?.resume();
  await v.play();
  await new Promise<void>((resolve) => {
    const tick = () => {
      if (o.signal.cancelled || v.ended || v.currentTime >= o.end - 0.03) return resolve();
      drawFrame(ctx, v, o.srcW, o.srcH, o.st, W, H);
      o.onProgress(Math.min(1, (v.currentTime - o.start) / dur));
      if ('requestVideoFrameCallback' in v) (v as HTMLVideoElement & { requestVideoFrameCallback: (cb: () => void) => void }).requestVideoFrameCallback(tick);
      else requestAnimationFrame(tick);
    };
    tick();
  });
  v.pause();
  if (rec.state !== 'inactive') rec.stop();
  await stopped;
  void actx?.close();
  v.removeAttribute('src');
  if (o.signal.cancelled) throw new Error('cancelled');
  const type = mime.split(';')[0];
  const blob = new Blob(chunks, { type });
  if (blob.size > MAX_BYTES + 1024 * 1024) throw new Error('The exported video is over 25 MB. Trim it shorter and try again.');
  return { blob, mime: type, w: W, h: H, duration: dur };
}

export async function exportImage(img: CanvasImageSource, srcW: number, srcH: number, st: EditState): Promise<{ blob: Blob; w: number; h: number }> {
  const [W, H] = outputSize(srcW, srcH, st, 2048);
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  drawFrame(c.getContext('2d')!, img, srcW, srcH, st, W, H);
  const blob = await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Export failed.'))), 'image/jpeg', 0.9));
  return { blob, w: W, h: H };
}
