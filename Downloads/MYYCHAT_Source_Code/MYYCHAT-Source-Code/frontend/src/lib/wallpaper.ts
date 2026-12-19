import { useSyncExternalStore, type CSSProperties } from 'react';

/** Chat wallpaper: one default for every chat, plus an optional override per chat. Kept in this browser only. */
export interface Wallpaper { id: string; dim: number; image?: string } // id = a preset id, or 'image' with a data URL
type Store = { all: Wallpaper; chats: Record<string, Wallpaper> };

export interface Preset { id: string; label: string; group: 'Plain' | 'Gradient' | 'Pattern'; light: CSSProperties; dark: CSSProperties }
const dots = (c: string) => `radial-gradient(${c} 1.3px, transparent 1.5px)`;
const grid = (c: string) => `linear-gradient(${c} 1px, transparent 1px), linear-gradient(90deg, ${c} 1px, transparent 1px)`;
const solid = (id: string, label: string, l: string, d: string): Preset => ({ id, label, group: 'Plain', light: { backgroundColor: l }, dark: { backgroundColor: d } });
const grad = (id: string, label: string, l: string, d: string): Preset => ({ id, label, group: 'Gradient', light: { backgroundImage: l }, dark: { backgroundImage: d } });

export const PRESETS: Preset[] = [
  solid('cream', 'Cream', '#efeae2', '#0b141a'),
  solid('mint', 'Mint', '#dff3e8', '#0f2a22'),
  solid('sky', 'Sky', '#dcecfa', '#10243a'),
  solid('blush', 'Blush', '#f9e1e6', '#33181f'),
  solid('lavender', 'Lavender', '#e8e2f8', '#221a3a'),
  solid('sand', 'Sand', '#f2e8d5', '#2a2314'),
  solid('slate', 'Slate', '#dfe3e8', '#1c2229'),
  solid('midnight', 'Midnight', '#1d2b3a', '#05090d'),
  grad('sunset', 'Sunset', 'linear-gradient(160deg,#ffd9b8,#f7a6b8 55%,#b9a3e8)', 'linear-gradient(160deg,#4a2b2b,#3b2146 60%,#1a1735)'),
  grad('ocean', 'Ocean', 'linear-gradient(160deg,#bfe9f5,#8ecae6 50%,#5a9fd4)', 'linear-gradient(160deg,#0d2b3e,#0b3a57 55%,#0a1f3a)'),
  grad('forest', 'Forest', 'linear-gradient(160deg,#d5eec7,#9fd6a8 55%,#5fb59a)', 'linear-gradient(160deg,#10281a,#0f3a2c 55%,#0b2330)'),
  grad('aurora', 'Aurora', 'linear-gradient(160deg,#c9f2e6,#bfd4ff 50%,#e0c7ff)', 'linear-gradient(160deg,#0c2f2f,#1b2a55 55%,#3a1f55)'),
  { id: 'dots', label: 'Dots', group: 'Pattern', light: { backgroundColor: '#efeae2', backgroundImage: dots('#cfc6b5'), backgroundSize: '22px 22px' }, dark: { backgroundColor: '#0b141a', backgroundImage: dots('#24333b'), backgroundSize: '22px 22px' } },
  { id: 'grid', label: 'Grid', group: 'Pattern', light: { backgroundColor: '#f4f6f8', backgroundImage: grid('#e1e6ec'), backgroundSize: '28px 28px' }, dark: { backgroundColor: '#10171d', backgroundImage: grid('#1b252d'), backgroundSize: '28px 28px' } },
  { id: 'diag', label: 'Stripes', group: 'Pattern', light: { backgroundColor: '#e9f1ee', backgroundImage: 'repeating-linear-gradient(45deg,#dbe8e3 0 2px,transparent 2px 16px)' }, dark: { backgroundColor: '#0e1a18', backgroundImage: 'repeating-linear-gradient(45deg,#16282a 0 2px,transparent 2px 16px)' } },
];

const KEY = 'chatsphere.wallpaper';
const DEFAULT: Wallpaper = { id: 'default', dim: 0 };
let store: Store = { all: DEFAULT, chats: {} };
try {
  const raw = localStorage.getItem(KEY);
  if (raw) store = { all: DEFAULT, chats: {}, ...JSON.parse(raw) };
} catch { /* private window or blocked storage: start with the default look */ }
const subs = new Set<() => void>();
let version = 0;
/** Returns false when the browser refused to save (storage full or blocked); the change still applies until reload. */
function commit(next: Store): boolean {
  store = next; version++;
  subs.forEach((f) => f());
  try { localStorage.setItem(KEY, JSON.stringify(next)); return true; } catch { return false; }
}
const sub = (f: () => void) => { subs.add(f); return () => void subs.delete(f); };

export const setWallpaper = (w: Wallpaper) => commit({ ...store, all: w });
export const resetWallpaper = () => commit({ ...store, all: DEFAULT });
export const setChatWallpaper = (chatId: number | string, w: Wallpaper | null) => {
  const chats = { ...store.chats };
  if (w) chats[String(chatId)] = w; else delete chats[String(chatId)];
  return commit({ ...store, chats });
};
export const getChatWallpaper = (chatId: number | string) => store.chats[String(chatId)] ?? null;

/** The wallpaper that applies to a chat: its own override, else the global one. */
export function useWallpaper(chatId?: number | string): Wallpaper {
  useSyncExternalStore(sub, () => version, () => 0);
  return (chatId !== undefined && store.chats[String(chatId)]) || store.all;
}
export function useChatOverride(chatId: number | string): Wallpaper | null {
  useSyncExternalStore(sub, () => version, () => 0);
  return store.chats[String(chatId)] ?? null;
}

/** Inline style for the message area. 'default' keeps the theme's own look from the stylesheet. */
export function wallpaperStyle(w: Wallpaper, dark: boolean): CSSProperties | undefined {
  const dim = w.dim > 0 ? `linear-gradient(rgb(0 0 0 / ${w.dim / 100}), rgb(0 0 0 / ${w.dim / 100}))` : '';
  if (w.id === 'image' && w.image) {
    return { backgroundImage: `${dim ? dim + ', ' : ''}url("${w.image}")`, backgroundSize: dim ? 'auto, cover' : 'cover', backgroundPosition: 'center', backgroundRepeat: 'no-repeat', backgroundAttachment: 'local' };
  }
  const p = PRESETS.find((x) => x.id === w.id);
  if (!p) return dim ? { backgroundImage: `${dim}, radial-gradient(var(--chat-dot) 1.2px, transparent 1.4px)`, backgroundSize: 'auto, 22px 22px' } : undefined;
  // Reset what the stylesheet sets for the default dotted look, so a gradient or colour is never tiled or dotted.
  const own = (dark ? p.dark : p.light) as CSSProperties;
  const s: CSSProperties = { backgroundImage: 'none', backgroundSize: 'auto', backgroundRepeat: 'repeat', ...own };
  if (p.group === 'Gradient') { s.backgroundSize = '100% 100%'; s.backgroundRepeat = 'no-repeat'; }
  if (dim) {
    s.backgroundImage = s.backgroundImage && s.backgroundImage !== 'none' ? `${dim}, ${s.backgroundImage}` : dim;
    s.backgroundSize = `auto, ${s.backgroundSize}`;
    s.backgroundRepeat = `repeat, ${s.backgroundRepeat}`;
  }
  return s;
}

/** Shrink a chosen photo so it is light enough to keep in the browser (about 1280 px wide, JPEG). */
export function shrinkImage(file: File, maxW = 1280): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const k = Math.min(1, maxW / img.width);
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      const g = c.getContext('2d');
      if (!g) return reject(new Error('Could not read that image.'));
      g.drawImage(img, 0, 0, c.width, c.height);
      let q = 0.82, out = c.toDataURL('image/jpeg', q);
      while (out.length > 700_000 && q > 0.4) { q -= 0.1; out = c.toDataURL('image/jpeg', q); }
      resolve(out);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That file is not an image the browser can open.')); };
    img.src = url;
  });
}
