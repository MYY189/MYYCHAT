import { useRef, useState } from 'react';
import { useTheme } from '../contexts/ThemeContext';
import { useToast } from '../contexts/ToastContext';
import { PRESETS, shrinkImage, wallpaperStyle, type Wallpaper } from '../lib/wallpaper';
import { Icon } from './Icon';

const GROUPS = ['Plain', 'Gradient', 'Pattern'] as const;

/** Swatches, an upload button, a "dim" slider and a live preview. `value === null` means "use my default" (per-chat mode). */
export function WallpaperPicker({ value, onChange, inheritLabel }: { value: Wallpaper | null; onChange: (w: Wallpaper | null) => boolean | void; inheritLabel?: string }) {
  const { theme } = useTheme();
  const toast = useToast();
  const fileIn = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const dark = theme === 'dark';
  const cur: Wallpaper = value ?? { id: 'default', dim: 0 };
  const set = (w: Wallpaper | null) => { if (onChange(w) === false) toast.warning('Your browser could not save this wallpaper, so it will reset when you reload. Try a smaller picture.'); };
  const upload = async (f: File | undefined) => {
    if (!f) return;
    if (!/^image\//.test(f.type)) return toast.warning('Please choose a picture (PNG, JPEG, WebP or GIF).');
    if (f.size > 15 * 1024 * 1024) return toast.warning('That picture is very large. Choose one under 15 MB.');
    setBusy(true);
    try { set({ id: 'image', image: await shrinkImage(f), dim: cur.id === 'image' ? cur.dim : 15 }); } catch (e) { toast.error(e); } finally { setBusy(false); }
  };
  const sw = (id: string, label: string, style?: React.CSSProperties) => (
    <button key={id} type="button" role="radio" aria-checked={cur.id === id && !!value || (!value && id === 'default')} aria-label={label} title={label}
      className={`wp-sw${(value ? cur.id === id : id === 'default') ? ' on' : ''}`} style={style} onClick={() => set(id === 'default' && inheritLabel ? null : { id, dim: cur.dim })}>
      {(value ? cur.id === id : id === 'default') && <Icon name="check" size={16} />}
    </button>
  );
  return (
    <div className="wp">
      <div className="wp-preview" style={wallpaperStyle(cur, dark)} aria-hidden="true">
        <span className="wp-b in">Are we still meeting at 5?</span>
        <span className="wp-b out">Yes, see you there.</span>
      </div>
      <div role="radiogroup" aria-label="Wallpaper" className="wp-groups">
        <div className="wp-group">
          <h4>{inheritLabel ? 'Default' : 'Theme'}</h4>
          <div className="wp-row">{sw('default', inheritLabel ?? 'Theme default')}</div>
        </div>
        {GROUPS.map((g) => (
          <div className="wp-group" key={g}>
            <h4>{g}</h4>
            <div className="wp-row">{PRESETS.filter((p) => p.group === g).map((p) => sw(p.id, p.label, (dark ? p.dark : p.light)))}</div>
          </div>
        ))}
        <div className="wp-group">
          <h4>Your photo</h4>
          <div className="wp-row">
            {cur.id === 'image' && value && cur.image && <button type="button" role="radio" aria-checked className="wp-sw on" aria-label="Your photo" style={{ backgroundImage: `url("${cur.image}")`, backgroundSize: 'cover' }}><Icon name="check" size={16} /></button>}
            <button type="button" className="btn btn-sm wp-up" disabled={busy} onClick={() => fileIn.current?.click()}><Icon name="image" size={16} /> {busy ? 'Preparing…' : cur.id === 'image' && value ? 'Choose another' : 'Upload a picture'}</button>
            <input ref={fileIn} type="file" accept="image/*" hidden aria-label="Choose wallpaper picture" onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ''; }} />
          </div>
        </div>
      </div>
      {(value && cur.id !== 'default') && (
        <label className="wp-dim">
          <span>Dim for easier reading <b>{cur.dim}%</b></span>
          <input type="range" min={0} max={60} step={5} value={cur.dim} aria-label="Dim wallpaper" onChange={(e) => set({ ...cur, dim: +e.target.value })} />
        </label>
      )}
    </div>
  );
}
