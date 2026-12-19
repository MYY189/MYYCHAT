import { ensureToken, refreshSession, setAccessToken } from '../api/client';

export type SocketStatus = 'connecting' | 'open' | 'closed';

/** Generic JSON websocket with token refresh and exponential backoff. */
export class ReconnectingSocket<In extends { type: string }, Out extends { type: string }> {
  private ws: WebSocket | null = null;
  private attempt = 0;
  private timer: number | null = null;
  private pingTimer: number | null = null;
  private stopped = true;
  private gen = 0;
  status: SocketStatus = 'closed';
  onFrame: (f: In) => void = () => {};
  onStatus: (s: SocketStatus) => void = () => {};
  /** Return true to stop reconnecting for this close code. */
  onClose: (code: number) => boolean = () => false;

  constructor(private path: string, private pingFrame: Out | null, private pingMs = 25000) {}

  private setStatus(s: SocketStatus) {
    this.status = s;
    this.onStatus(s);
  }

  start() {
    this.stopped = false;
    void this.open();
  }

  private async open() {
    if (this.stopped) return;
    const gen = ++this.gen;
    this.setStatus('connecting');
    const token = await ensureToken();
    if (this.stopped || gen !== this.gen) return;
    if (!token) {
      this.schedule();
      return;
    }
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const sep = this.path.includes('?') ? '&' : '?';
    // Same origin by default. When the site is on Vercel (which cannot proxy WebSockets) set VITE_WS_URL, e.g. wss://api.example.com
    const base = ((import.meta.env.VITE_WS_URL as string | undefined) ?? '').replace(/\/+$/, '') || `${proto}://${location.host}`;
    const ws = new WebSocket(`${base}${this.path}${sep}token=${encodeURIComponent(token)}`);
    this.ws = ws;
    ws.onopen = () => {
      if (gen !== this.gen) return;
      this.attempt = 0;
      this.setStatus('open');
      if (this.pingFrame) {
        this.pingTimer = window.setInterval(() => this.send(this.pingFrame as Out), this.pingMs);
      }
    };
    ws.onmessage = (ev) => {
      try {
        this.onFrame(JSON.parse(ev.data as string) as In);
      } catch {
        /* ignore malformed frame */
      }
    };
    ws.onclose = (ev) => {
      if (gen !== this.gen) return;
      this.clearPing();
      this.ws = null;
      this.setStatus('closed');
      if (this.stopped) return;
      if (this.onClose(ev.code)) {
        this.stopped = true;
        return;
      }
      if (ev.code === 4401) {
        // token rejected: refresh before reconnecting
        setAccessToken(null);
        void refreshSession().then(() => this.schedule(true));
        return;
      }
      this.schedule();
    };
    ws.onerror = () => {
      /* close handler follows */
    };
  }

  private schedule(immediate = false) {
    if (this.stopped) return;
    const delay = immediate ? 200 : Math.min(30000, 1000 * 2 ** this.attempt) + Math.random() * 500;
    this.attempt++;
    this.timer = window.setTimeout(() => void this.open(), delay);
  }

  private clearPing() {
    if (this.pingTimer) window.clearInterval(this.pingTimer);
    this.pingTimer = null;
  }

  send(frame: Out): boolean {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(frame));
      return true;
    }
    return false;
  }

  /** Force a fresh connection (e.g. after being admitted to a meeting). */
  reconnect() {
    this.gen++;
    this.clearPing();
    const old = this.ws;
    this.ws = null;
    if (old) {
      old.onclose = null;
      old.close();
    }
    this.attempt = 0;
    void this.open();
  }

  stop() {
    this.stopped = true;
    this.gen++;
    if (this.timer) window.clearTimeout(this.timer);
    this.clearPing();
    const old = this.ws;
    this.ws = null;
    if (old) {
      old.onclose = null;
      old.close();
    }
    this.setStatus('closed');
  }
}
