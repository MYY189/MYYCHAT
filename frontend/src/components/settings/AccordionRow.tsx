import { useEffect, useRef, type ReactNode } from 'react';
import { Icon, type IconName } from '../Icon';

export type Tone = 'brand' | 'ok' | 'info' | 'warn' | 'accent' | 'danger';

interface Props {
  id: string;
  icon: IconName;
  tone: Tone;
  title: string;
  subtitle: string;
  open: boolean;
  onToggle: (id: string) => void;
  children: ReactNode;
}

/** One settings row. The heading button expands a body with a smooth height animation (grid 0fr -> 1fr). */
export function AccordionRow({ id, icon, tone, title, subtitle, open, onToggle, children }: Props) {
  const ref = useRef<HTMLElement>(null);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      if (!open) return;
    }
    if (open) {
      const t = window.setTimeout(() => ref.current?.scrollIntoView({ block: 'nearest', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }), 30);
      return () => window.clearTimeout(t);
    }
  }, [open]);
  return (
    <section className={`st-item ${open ? 'open' : ''}`} id={id} ref={ref}>
      <h2 className="st-h">
        <button type="button" className="st-trigger" id={`${id}-btn`} aria-expanded={open} aria-controls={`${id}-panel`} onClick={() => onToggle(id)}>
          <span className="st-ico" data-tone={tone} aria-hidden="true"><Icon name={icon} size={20} /></span>
          <span className="st-txt"><span className="st-title">{title}</span><span className="st-sub">{subtitle}</span></span>
          <span className="st-chev" aria-hidden="true"><Icon name="back" size={18} /></span>
        </button>
      </h2>
      <div className="st-panel" id={`${id}-panel`} role="region" aria-labelledby={`${id}-btn`}>
        <div className="st-panel-in"><div className="st-body">{children}</div></div>
      </div>
    </section>
  );
}
