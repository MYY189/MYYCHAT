import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { lsGet, lsSet } from '../lib/util';

export type Theme = 'light' | 'dark';
export const PALETTES = [
  { id: 'indigo', label: 'Indigo', note: 'Indigo and coral', h: 275, ah: 25 },
  { id: 'emerald', label: 'Emerald', note: 'Emerald and amber', h: 165, ah: 75 },
  { id: 'rose', label: 'Rose', note: 'Rose and violet', h: 355, ah: 290 },
  { id: 'ocean', label: 'Ocean', note: 'Ocean blue and gold', h: 235, ah: 55 },
  { id: 'violet', label: 'Violet', note: 'Violet and lime', h: 305, ah: 125 },
  { id: 'teal', label: 'Teal', note: 'Teal and coral', h: 195, ah: 30 },
  { id: 'sunset', label: 'Sunset', note: 'Orange and indigo', h: 50, ah: 270 },
  { id: 'crimson', label: 'Crimson', note: 'Crimson and teal', h: 20, ah: 195 },
  { id: 'forest', label: 'Forest', note: 'Forest green and rose', h: 145, ah: 10 },
  { id: 'sky', label: 'Sky', note: 'Sky blue and orange', h: 220, ah: 55 },
  { id: 'plum', label: 'Plum', note: 'Plum and gold', h: 330, ah: 90 },
  { id: 'gold', label: 'Gold', note: 'Gold and navy', h: 85, ah: 255 },
  { id: 'lime', label: 'Lime', note: 'Lime and magenta', h: 125, ah: 335 },
  { id: 'slate', label: 'Slate', note: 'Slate blue and amber', h: 255, ah: 75 },
  { id: 'mint', label: 'Mint', note: 'Mint and purple', h: 175, ah: 300 },
  { id: 'berry', label: 'Berry', note: 'Berry and mint', h: 345, ah: 170 },
] as const;
export type Palette = (typeof PALETTES)[number]['id'];
interface ThemeApi {
  theme: Theme;
  setTheme: (t: Theme) => void;
  toggle: () => void;
  palette: Palette;
  setPalette: (p: Palette) => void;
}
const Ctx = createContext<ThemeApi | null>(null);

function initial(): Theme {
  const s = lsGet('chatsphere.theme');
  if (s === 'light' || s === 'dark') return s;
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function initialPalette(): Palette {
  const s = lsGet('myy.palette');
  return PALETTES.some((p) => p.id === s) ? (s as Palette) : 'emerald';
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<Theme>(initial);
  const [palette, setPaletteState] = useState<Palette>(initialPalette);
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);
  useEffect(() => {
    document.documentElement.setAttribute('data-template', 'modern');
  }, []);
  useEffect(() => {
    document.documentElement.setAttribute('data-palette', palette);
  }, [palette]);
  const setPalette = (p: Palette) => {
    lsSet('myy.palette', p);
    setPaletteState(p);
  };
  const setTheme = (t: Theme) => {
    lsSet('chatsphere.theme', t);
    setThemeState(t);
  };
  return <Ctx.Provider value={{ theme, setTheme, palette, setPalette, toggle: () => setTheme(theme === 'dark' ? 'light' : 'dark') }}>{children}</Ctx.Provider>;
}
export function useTheme(): ThemeApi {
  const c = useContext(Ctx);
  if (!c) throw new Error('ThemeProvider missing');
  return c;
}
