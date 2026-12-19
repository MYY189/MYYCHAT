import { describe, expect, it } from 'vitest';
import { PRESETS, wallpaperStyle } from './wallpaper';

describe('wallpaperStyle', () => {
  it('keeps the theme look for the default wallpaper', () => {
    expect(wallpaperStyle({ id: 'default', dim: 0 }, false)).toBeUndefined();
  });
  it('never tiles a gradient and picks the dark variant in dark mode', () => {
    const l = wallpaperStyle({ id: 'ocean', dim: 0 }, false)!;
    const d = wallpaperStyle({ id: 'ocean', dim: 0 }, true)!;
    expect(l.backgroundSize).toBe('100% 100%');
    expect(l.backgroundImage).not.toEqual(d.backgroundImage);
  });
  it('layers the dim overlay above the picture', () => {
    const s = wallpaperStyle({ id: 'image', image: 'data:image/jpeg;base64,AA', dim: 30 }, false)!;
    expect(String(s.backgroundImage).startsWith('linear-gradient(rgb(0 0 0 / 0.3)')).toBe(true);
  });
  it('has unique preset ids', () => {
    expect(new Set(PRESETS.map((p) => p.id)).size).toBe(PRESETS.length);
  });
});
