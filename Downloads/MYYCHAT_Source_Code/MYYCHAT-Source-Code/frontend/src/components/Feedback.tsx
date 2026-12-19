import type { ReactNode } from 'react';
import { Icon, type IconName } from './Icon';

export function Spinner({ label = 'Loading' }: { label?: string }) {
  return <span className="spinner" role="status" aria-label={label} />;
}
export function Loading({ label = 'Loading' }: { label?: string }) {
  return (
    <div className="center-fill">
      <Spinner label={label} />
    </div>
  );
}
export function Empty({ title, children, action, icon }: { title: string; children?: ReactNode; action?: ReactNode; icon?: IconName }) {
  return (
    <div className="empty">
      {icon && <span className="empty-art" aria-hidden="true"><Icon name={icon} size={28} /></span>}
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}
export function Logo({ size = 28, label }: { size?: number; label?: string }) {
  return <img className="logo-img" src="/logo.png" srcSet="/logo-192.png 192w, /logo.png 512w" sizes={`${size}px`} width={size} height={size} alt={label ?? ''} aria-hidden={label ? undefined : true} draggable={false} />;
}

/** Placeholder rows shown while a list loads. Keeps the "Loading" status role for assistive tech. */
export function RowSkeleton({ rows = 5, label = 'Loading' }: { rows?: number; label?: string }) {
  return (
    <div className="skel-list" role="status" aria-label={label}>
      {Array.from({ length: rows }, (_, i) => (
        <div className="skel-row" key={i} aria-hidden="true">
          <i className="skeleton skel-avatar" />
          <span className="skel-lines"><i className="skeleton" style={{ width: `${48 + ((i * 17) % 30)}%` }} /><i className="skeleton" style={{ width: `${68 + ((i * 11) % 24)}%` }} /></span>
        </div>
      ))}
    </div>
  );
}
