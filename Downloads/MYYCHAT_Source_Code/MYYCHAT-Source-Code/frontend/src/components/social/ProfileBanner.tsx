import { useRef, useState } from 'react';
import { postsApi, socialApi } from '../../api/endpoints';
import type { SocialProfileT } from '../../api/types';
import { useToast } from '../../contexts/ToastContext';
import { Dialog } from '../Dialog';
import { Icon } from '../Icon';

export const BANNER_PRESETS = 12;

/** The profile background: an uploaded picture, a preset gradient, a chosen colour, or an automatic one from the user id. */
export function bannerStyle(p: Pick<SocialProfileT, 'id' | 'banner'>): { className: string; style: React.CSSProperties } {
  const b = p.banner;
  if (b?.image) return { className: 'soc-banner img', style: { backgroundImage: `url(${b.image})` } };
  if (b?.style.startsWith('preset:')) return { className: `soc-banner bn-${b.style.slice(7)}`, style: {} };
  if (b?.style.startsWith('color:')) return { className: 'soc-banner solid', style: { ['--bc' as string]: b.style.slice(6) } };
  return { className: 'soc-banner', style: { ['--ph' as string]: (p.id * 53) % 360 } };
}

export function ProfileBanner({ p }: { p: SocialProfileT }) {
  const { className, style } = bannerStyle(p);
  return <div className={className} style={style} aria-hidden="true" />;
}

export function BannerDialog({ p, onClose, onSaved }: { p: SocialProfileT; onClose: () => void; onSaved: (p: SocialProfileT) => void }) {
  const toast = useToast();
  const [style, setStyle] = useState(p.banner?.style ?? '');
  const [color, setColor] = useState(p.banner?.style.startsWith('color:') ? p.banner.style.slice(6) : '#3b82f6');
  const [image, setImage] = useState<{ id: number; url: string } | 'remove' | null>(null);
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const shownImage = image === 'remove' ? null : image ? image.url : p.banner?.image ?? null;

  const preview = bannerStyle({ id: p.id, banner: { style, image: shownImage } });
  const pick = async (f: File | undefined) => {
    if (!f) return;
    if (!f.type.startsWith('image/')) { toast.error(new Error('Choose an image file.')); return; }
    setBusy(true);
    try {
      const m = await postsApi.upload(f);
      setImage({ id: m.id, url: m.url });
    } catch (e) { toast.error(e); } finally { setBusy(false); }
  };
  const save = async () => {
    setBusy(true);
    try {
      const body: { banner: string; banner_media?: number | null } = { banner: style };
      if (image === 'remove') body.banner_media = null;
      else if (image) body.banner_media = image.id;
      await socialApi.updateMe(body);
      onSaved(await socialApi.profile(p.handle));
      toast.success('Background updated');
      onClose();
    } catch (e) { toast.error(e); } finally { setBusy(false); }
  };

  return (
    <Dialog title="Profile background" onClose={onClose} wide footer={<>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn btn-primary" disabled={busy} onClick={() => void save()}>Save</button>
    </>}>
      <div className={`${preview.className} bn-preview`} style={preview.style} role="img" aria-label="Preview of your background" />
      <h3 className="opt-label">Picture</h3>
      <div className="bn-row">
        <input ref={file} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden aria-label="Choose a background picture" onChange={(e) => void pick(e.target.files?.[0])} />
        <button type="button" className="btn btn-sm" disabled={busy} onClick={() => file.current?.click()}><Icon name="image" size={16} /> Upload picture</button>
        {shownImage && <button type="button" className="btn btn-sm" onClick={() => setImage('remove')}>Remove picture</button>}
      </div>
      <h3 className="opt-label">Style</h3>
      <div className="bn-grid" role="radiogroup" aria-label="Background style">
        <button type="button" role="radio" aria-checked={style === ''} aria-label="Automatic" className={`bn-swatch bn-auto${style === '' ? ' on' : ''}`} onClick={() => setStyle('')}>Auto</button>
        {Array.from({ length: BANNER_PRESETS }, (_, i) => (
          <button key={i} type="button" role="radio" aria-checked={style === `preset:${i}`} aria-label={`Style ${i + 1}`} className={`bn-swatch bn-${i}${style === `preset:${i}` ? ' on' : ''}`} onClick={() => setStyle(`preset:${i}`)} />
        ))}
      </div>
      <label className="bn-color">Custom colour
        <input type="color" value={color} aria-label="Custom colour" onChange={(e) => { setColor(e.target.value); setStyle(`color:${e.target.value}`); }} />
      </label>
      <p className="muted bn-note">A picture, when set, is shown instead of the style. Your background is visible to anyone who can see your profile.</p>
    </Dialog>
  );
}
