import { hueFor, initials } from '../lib/util';

export function Avatar({ name, src, id, size = 40, online }: { name: string; src?: string | null; id?: number | string; size?: number; online?: boolean }) {
  const hue = hueFor(id ?? name);
  return (
    <span className="avatar" style={{ width: size, height: size, fontSize: size * 0.38, background: src ? undefined : `hsl(${hue} 38% 34%)` }}>
      {src ? <img src={src} alt="" loading="lazy" /> : <span aria-hidden="true">{initials(name)}</span>}
      {online !== undefined && <i className={`dot ${online ? 'on' : ''}`} aria-label={online ? 'Online' : 'Offline'} role="img" />}
    </span>
  );
}
