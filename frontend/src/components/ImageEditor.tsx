import { useRef, useState } from 'react';
import { Avatar } from './Avatar';
import { Icon } from './Icon';
import { useToast } from '../contexts/ToastContext';
import { hueFor } from '../lib/util';

const TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
const LIMIT = { avatar: 2, banner: 4 } as const; // MB, same as the server

/** Cover banner with the round photo on top. Admins get Change / Remove buttons; everyone else just sees it. */
export function ImageEditor({ name, id, avatarUrl, bannerUrl, canEdit, onUpload, onRemove }: {
  name: string; id: number | string; avatarUrl?: string | null; bannerUrl?: string | null; canEdit: boolean;
  onUpload: (kind: 'avatar' | 'banner', file: File) => Promise<void>; onRemove: (kind: 'avatar' | 'banner') => Promise<void>;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState<null | 'avatar' | 'banner'>(null);
  const avatarIn = useRef<HTMLInputElement>(null);
  const bannerIn = useRef<HTMLInputElement>(null);
  const hue = hueFor(id);

  const pick = async (kind: 'avatar' | 'banner', file: File | undefined) => {
    if (!file) return;
    if (!TYPES.includes(file.type)) return toast.warning('Please choose a PNG, JPEG, GIF or WebP image.');
    if (file.size > LIMIT[kind] * 1024 * 1024) return toast.warning(`That image is too big. The ${kind === 'avatar' ? 'photo' : 'banner'} limit is ${LIMIT[kind]} MB.`);
    setBusy(kind);
    try { await onUpload(kind, file); toast.success(kind === 'avatar' ? 'Photo updated' : 'Banner updated'); } catch (e) { toast.error(e); } finally { setBusy(null); }
  };
  const remove = async (kind: 'avatar' | 'banner') => {
    setBusy(kind);
    try { await onRemove(kind); toast.success(kind === 'avatar' ? 'Photo removed' : 'Banner removed'); } catch (e) { toast.error(e); } finally { setBusy(null); }
  };

  return (
    <div className="imged">
      <div className={`imged-banner${bannerUrl ? ' has' : ''}`} style={bannerUrl ? undefined : { background: `linear-gradient(120deg, hsl(${hue} 45% 38%), hsl(${(hue + 50) % 360} 50% 52%))` }}>
        {bannerUrl && <img src={bannerUrl} alt={`${name} banner`} />}
        {canEdit && (
          <div className="imged-banner-actions">
            <button type="button" className="btn btn-sm imged-btn" disabled={busy !== null} onClick={() => bannerIn.current?.click()}><Icon name="image" size={14} /> {busy === 'banner' ? 'Uploading…' : bannerUrl ? 'Change banner' : 'Add banner'}</button>
            {bannerUrl && <button type="button" className="btn btn-sm imged-btn" disabled={busy !== null} onClick={() => void remove('banner')}>Remove</button>}
          </div>
        )}
        <input ref={bannerIn} type="file" accept={TYPES.join(',')} hidden aria-label="Choose banner image" onChange={(e) => { void pick('banner', e.target.files?.[0]); e.target.value = ''; }} />
      </div>
      <div className="imged-avatar">
        <Avatar name={name} src={avatarUrl} id={id} size={88} />
        {canEdit && (
          <>
            <button type="button" className="imged-cam" aria-label={avatarUrl ? 'Change photo' : 'Add photo'} title={avatarUrl ? 'Change photo' : 'Add photo'} disabled={busy !== null} onClick={() => avatarIn.current?.click()}><Icon name="camera" size={16} /></button>
            {avatarUrl && <button type="button" className="imged-rm" disabled={busy !== null} onClick={() => void remove('avatar')}>Remove photo</button>}
          </>
        )}
        <input ref={avatarIn} type="file" accept={TYPES.join(',')} hidden aria-label="Choose photo" onChange={(e) => { void pick('avatar', e.target.files?.[0]); e.target.value = ''; }} />
      </div>
    </div>
  );
}
