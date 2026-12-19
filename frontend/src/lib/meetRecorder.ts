// Host-side meeting recorder. Everything happens in the host's browser: the video grid is drawn onto a canvas, the
// microphones of everyone the host can hear are mixed with WebAudio, and MediaRecorder writes the result to a file on the
// host's device (streamed straight to disk when the browser allows it). Nothing is uploaded.

export interface RecTile { key: string; name: string; stream: MediaStream | null; screen: MediaStream | null; camOn: boolean; sharing: boolean; me: boolean }
export interface RecSources { tiles: RecTile[]; audio: MediaStream[]; title: string }

const MIMES = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'];
export const recordingSupported = (): boolean => typeof MediaRecorder !== 'undefined' && typeof HTMLCanvasElement.prototype.captureStream === 'function' && !!(window.AudioContext || (window as unknown as { webkitAudioContext?: unknown }).webkitAudioContext);
const initials = (n: string) => n.trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase() || '?';
const hue = (s: string) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);

type FileWriter = { write: (b: Blob) => Promise<void>; close: () => Promise<void> };

export class MeetingRecorder {
  readonly canvas = document.createElement('canvas');
  private ctx = this.canvas.getContext('2d', { alpha: false })!;
  private vids = new Map<MediaStream, HTMLVideoElement>();
  private actx: AudioContext;
  private dest: MediaStreamAudioDestinationNode;
  private srcs = new Map<MediaStream, MediaStreamAudioSourceNode>();
  private rec: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private timer = 0;
  private writer: FileWriter | null = null;
  private writes: Promise<void> = Promise.resolve();
  private t0 = 0;
  mime = '';
  startedAt = 0;
  bytes = 0;
  onError: (m: string) => void = () => {};

  constructor(private get: () => RecSources, private W = 1280, private H = 720) {
    this.canvas.width = W;
    this.canvas.height = H;
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.actx = new AC();
    this.dest = this.actx.createMediaStreamDestination();
  }

  /** Must be called from a click so the browser may show a "save as" picker. Returns false if the user cancelled it. */
  async chooseFile(name: string): Promise<boolean> {
    const w = window as unknown as { showSaveFilePicker?: (o: unknown) => Promise<{ createWritable: () => Promise<FileWriter> }> };
    if (!w.showSaveFilePicker) return true; // falls back to an in-memory recording that downloads at the end
    try {
      const h = await w.showSaveFilePicker({ suggestedName: name, types: [{ description: 'Video', accept: { 'video/webm': ['.webm'] } }] });
      this.writer = await h.createWritable();
      return true;
    } catch (e) {
      return (e as Error).name !== 'AbortError';
    }
  }

  private video(s: MediaStream): HTMLVideoElement {
    let v = this.vids.get(s);
    if (!v) {
      v = document.createElement('video');
      v.muted = true;
      v.playsInline = true;
      v.srcObject = s;
      void v.play().catch(() => {});
      this.vids.set(s, v);
    }
    return v;
  }

  private syncAudio(streams: MediaStream[]) {
    const live = new Set(streams.filter((s) => s.getAudioTracks().length));
    for (const [s, node] of this.srcs) if (!live.has(s)) { node.disconnect(); this.srcs.delete(s); }
    for (const s of live) if (!this.srcs.has(s)) { const n = this.actx.createMediaStreamSource(s); n.connect(this.dest); this.srcs.set(s, n); }
  }

  private paint(r: { x: number; y: number; w: number; h: number }, t: RecTile, showScreen: boolean) {
    const { ctx } = this;
    const pad = 6;
    const x = r.x + pad, y = r.y + pad, w = r.w - pad * 2, h = r.h - pad * 2;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 14);
    ctx.clip();
    ctx.fillStyle = `hsl(${hue(t.name)} 30% 16%)`;
    ctx.fillRect(x, y, w, h);
    const src = showScreen ? t.screen : t.camOn ? t.stream : null;
    const v = src ? this.video(src) : null;
    if (v && v.readyState >= 2 && v.videoWidth) {
      const s = showScreen ? Math.min(w / v.videoWidth, h / v.videoHeight) : Math.max(w / v.videoWidth, h / v.videoHeight);
      const dw = v.videoWidth * s, dh = v.videoHeight * s;
      if (showScreen) { ctx.fillStyle = '#000'; ctx.fillRect(x, y, w, h); }
      ctx.drawImage(v, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
    } else {
      const rad = Math.min(w, h) * 0.2;
      ctx.fillStyle = `hsl(${hue(t.name)} 45% 42%)`;
      ctx.beginPath();
      ctx.arc(x + w / 2, y + h / 2, rad, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = `600 ${rad * 0.9}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(initials(t.name), x + w / 2, y + h / 2 + 2);
    }
    ctx.restore();
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    const label = t.name + (showScreen ? ' (screen)' : '');
    ctx.font = '600 15px system-ui, sans-serif';
    const tw = ctx.measureText(label).width + 18;
    ctx.beginPath();
    ctx.roundRect(x + 10, y + h - 34, tw, 24, 8);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, x + 19, y + h - 22);
  }

  private draw = () => {
    const { ctx, W, H } = this;
    const src = this.get();
    this.syncAudio(src.audio);
    ctx.fillStyle = '#0b0d12';
    ctx.fillRect(0, 0, W, H);
    const tiles = src.tiles;
    const sharer = tiles.find((t) => t.sharing && t.screen);
    if (sharer) {
      const others = tiles.filter((t) => t !== sharer).slice(0, 6);
      const sideW = others.length ? Math.round(W * 0.22) : 0;
      this.paint({ x: 0, y: 0, w: W - sideW, h: H }, sharer, true);
      const hh = others.length ? H / others.length : H;
      others.forEach((t, i) => this.paint({ x: W - sideW, y: i * hh, w: sideW, h: hh }, t, false));
    } else if (tiles.length) {
      const cols = Math.ceil(Math.sqrt(tiles.length));
      const rows = Math.ceil(tiles.length / cols);
      const cw = W / cols, ch = H / rows;
      tiles.forEach((t, i) => {
        const row = Math.floor(i / cols);
        const inRow = row === rows - 1 ? tiles.length - row * cols : cols;
        const off = ((cols - inRow) * cw) / 2;
        this.paint({ x: off + (i % cols) * cw, y: row * ch, w: cw, h: ch }, t, false);
      });
    }
    // small recording badge so the file itself shows what it is
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.beginPath();
    ctx.roundRect(14, 14, 190, 30, 10);
    ctx.fill();
    ctx.fillStyle = '#ff4b4b';
    ctx.beginPath();
    ctx.arc(32, 29, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.font = '600 14px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const s = Math.floor((Date.now() - this.t0) / 1000);
    ctx.fillText(`REC ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} · ${src.title.slice(0, 14)}`, 46, 30);
  };

  async start(): Promise<void> {
    this.mime = MIMES.find((m) => MediaRecorder.isTypeSupported(m)) ?? '';
    if (!this.mime) throw new Error('This browser cannot record video.');
    await this.actx.resume();
    this.t0 = this.startedAt = Date.now();
    this.draw();
    // setInterval keeps running at least once a second in background tabs, unlike requestAnimationFrame
    this.timer = window.setInterval(this.draw, 1000 / 20);
    const stream = this.canvas.captureStream(20);
    this.dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
    const rec = new MediaRecorder(stream, { mimeType: this.mime, videoBitsPerSecond: 1_800_000, audioBitsPerSecond: 96_000 });
    rec.ondataavailable = (e) => {
      if (!e.data.size) return;
      this.bytes += e.data.size;
      if (this.writer) {
        const w = this.writer;
        this.writes = this.writes.then(() => w.write(e.data)).catch(() => this.onError('Could not write to the file. Recording stopped.'));
      } else this.chunks.push(e.data);
    };
    rec.onerror = () => this.onError('The recorder stopped unexpectedly.');
    rec.start(1000);
    this.rec = rec;
  }

  /** Stops, and returns the finished file as a Blob when it was kept in memory (null when it was streamed to disk). */
  async stop(): Promise<{ blob: Blob | null; mime: string }> {
    window.clearInterval(this.timer);
    const rec = this.rec;
    if (rec && rec.state !== 'inactive') {
      await new Promise<void>((res) => { rec.onstop = () => res(); rec.stop(); });
    }
    await this.writes;
    await this.writer?.close().catch(() => {});
    for (const n of this.srcs.values()) n.disconnect();
    this.srcs.clear();
    for (const v of this.vids.values()) { v.pause(); v.srcObject = null; }
    this.vids.clear();
    void this.actx.close();
    const blob = this.writer ? null : new Blob(this.chunks, { type: this.mime.split(';')[0] });
    this.chunks = [];
    return { blob, mime: this.mime };
  }
}
