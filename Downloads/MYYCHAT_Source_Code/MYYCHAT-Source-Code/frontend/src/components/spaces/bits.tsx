import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Dialog } from '../Dialog';
import { Icon } from '../Icon';
import { categoryLabel } from '../../api/spacesPro';

/** Small inline icons that the shared icon set does not have. */
const PATHS = {
  bell: 'M6 9a6 6 0 1 1 12 0c0 4 1.500 5.500 2 6.500H4C4.500 14.500 6 13 6 9ZM10 19a2 2 0 0 0 4 0',
  bookmark: 'M7 4h10a1 1 0 0 1 1 1v15l-6-4-6 4V5a1 1 0 0 1 1-1Z',
  flag: 'M5 21V4M5 4h11l-2 4 2 4H5',
  share: 'M12 15V4m0 0L8 8m4-4 4 4M5 13v6a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-6',
  shield: 'M12 3l7 3v5c0 4.500-3 8-7 10-4-2-7-5.500-7-10V6l7-3Z',
  verified: 'M12 2.500l2.400 1.800 3-.1.9 2.900 2.400 1.800-.9 2.800.9 2.800-2.400 1.800-.9 2.900-3-.1L12 21.500l-2.400-1.800-3 .1-.9-2.900-2.400-1.800.9-2.800-.9-2.800 2.400-1.800.9-2.900 3 .1L12 2.500ZM8.500 12.200l2.500 2.500 4.500-5',
} as const;
export function SIcon({ name, size = 20, filled }: { name: keyof typeof PATHS; size?: number; filled?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d={PATHS[name]} />
    </svg>
  );
}

export function VerifiedBadge({ size = 16 }: { size?: number }) {
  return <span className="sx-verified" title="Verified" role="img" aria-label="Verified"><SIcon name="verified" size={size} /></span>;
}
export function CategoryChip({ category }: { category: string }) {
  return category ? <span className="chip sx-cat">{categoryLabel(category)}</span> : null;
}

/** A dialog that fills the whole screen on phones (see spaces.css). */
export function Sheet({ title, onClose, children, footer }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  return (
    <Dialog title={title} onClose={onClose} wide footer={footer}>
      <div className="sheet-body stack">{children}</div>
    </Dialog>
  );
}

/** A segmented row of tabs (roving buttons with tab semantics). */
export function Tabs<T extends string>({ tabs, value, onChange, label }: { tabs: { id: T; label: string; badge?: number }[]; value: T; onChange: (t: T) => void; label: string }) {
  return (
    <div className="sx-tabs" role="tablist" aria-label={label}>
      {tabs.map((t) => (
        <button key={t.id} type="button" role="tab" aria-selected={value === t.id} className={`sx-tab${value === t.id ? ' on' : ''}`} onClick={() => onChange(t.id)}>
          {t.label}{t.badge ? <b className="badge inline">{t.badge > 99 ? '99+' : t.badge}</b> : null}
        </button>
      ))}
    </div>
  );
}

/** A button with a small dropdown menu. Closes on outside click and Escape. */
export function MenuButton({ label, icon, children, className = 'icon-btn' }: { label: string; icon: ReactNode; children: (close: () => void) => ReactNode; className?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } };
    document.addEventListener('mousedown', down);
    document.addEventListener('keydown', key, true);
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key, true); };
  }, [open]);
  return (
    <div className="menu-anchor sx-menu" ref={ref}>
      <button type="button" className={className} aria-label={label} title={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{icon}</button>
      {open && <div className="popover sx-pop" role="menu">{children(() => setOpen(false))}</div>}
    </div>
  );
}

/** Ask for a short text (a report reason, a ban reason). */
export function ReasonDialog({ title, label, cta, danger, required, onSubmit, onClose }: { title: string; label: string; cta: string; danger?: boolean; required?: boolean; onSubmit: (reason: string) => Promise<void>; onClose: () => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Dialog title={title} onClose={onClose} footer={
      <>
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`} disabled={busy || (required && !text.trim())} onClick={async () => { setBusy(true); try { await onSubmit(text.trim()); onClose(); } catch { setBusy(false); } }}>{cta}</button>
      </>
    }>
      <label className="field"><span>{label}</span><textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={300} autoFocus /></label>
    </Dialog>
  );
}

export const roleText = (r: string) => (r === 'owner' ? 'the owner' : r === 'admin' ? 'an admin' : r === 'moderator' ? 'a moderator' : r === 'editor' ? 'an editor' : 'a member');

export function Back({ onClick }: { onClick: () => void }) {
  return <button type="button" className="icon-btn only-mobile" aria-label="Back" onClick={onClick}><Icon name="back" /></button>;
}
