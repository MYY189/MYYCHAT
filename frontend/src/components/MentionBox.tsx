import { forwardRef, useEffect, useImperativeHandle, useRef, useState, type InputHTMLAttributes, type KeyboardEvent, type TextareaHTMLAttributes } from 'react';
import type { Mentionable } from '../api/types';
import { activeMention, applyMention, type Mention } from '../lib/mentions';
import { Avatar } from './Avatar';

type Common = { value: string; onChange: (v: string) => void; candidates?: Mentionable[]; search?: (q: string) => Promise<Mentionable[]>; onPick?: (m: Mention) => void };
type Props =
  | (Common & { as?: 'textarea' } & Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange'>)
  | (Common & { as: 'input' } & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>);

/** A text field that opens a people list when you type "@". Works with a fixed list (chat members) or a search function. */
export const MentionBox = forwardRef<HTMLTextAreaElement | HTMLInputElement | null, Props>(function MentionBox(props, outer) {
  const { as = 'textarea', value, onChange, candidates, search, onPick, onKeyDown, onSelect, onBlur, ...rest } = props as Common & { as?: string; onKeyDown?: (e: KeyboardEvent<HTMLElement>) => void; onSelect?: (e: never) => void; onBlur?: (e: never) => void } & Record<string, unknown>;
  const el = useRef<HTMLTextAreaElement | HTMLInputElement>(null);
  useImperativeHandle(outer, () => el.current as HTMLTextAreaElement | HTMLInputElement);
  const [open, setOpen] = useState<{ start: number; query: string } | null>(null);
  const [list, setList] = useState<Mentionable[]>([]);
  const [sel, setSel] = useState(0);

  const update = (v: string, caret: number) => setOpen(activeMention(v, caret));

  useEffect(() => {
    if (!open) { setList([]); return; }
    const q = open.query.toLowerCase();
    if (candidates) {
      setList(candidates.filter((c) => c.name.toLowerCase().includes(q) || (c.handle ?? '').toLowerCase().includes(q)).slice(0, 6));
      setSel(0);
      return;
    }
    if (!search) return;
    let live = true;
    const t = window.setTimeout(() => { search(open.query).then((r) => { if (live) { setList(r.slice(0, 6)); setSel(0); } }).catch(() => { if (live) setList([]); }); }, 150);
    return () => { live = false; window.clearTimeout(t); };
  }, [open, candidates, search]);

  const pick = (c: Mentionable) => {
    const node = el.current;
    if (!open || !node) return;
    const caret = node.selectionStart ?? value.length;
    const r = applyMention(value, open.start, caret, c.name);
    onChange(r.text);
    onPick?.({ id: c.id, name: c.name, handle: c.handle });
    setOpen(null);
    requestAnimationFrame(() => { node.focus(); node.setSelectionRange(r.caret, r.caret); });
  };

  const keys = (e: KeyboardEvent<HTMLElement>) => {
    if (open && list.length > 0) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => (s + 1) % list.length); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => (s - 1 + list.length) % list.length); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); pick(list[sel]); return; }
    }
    if (open && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(null); return; }
    onKeyDown?.(e);
  };

  const shared = {
    ref: el as never,
    value,
    onChange: (e: { target: { value: string; selectionStart: number | null } }) => { onChange(e.target.value); update(e.target.value, e.target.selectionStart ?? e.target.value.length); },
    onKeyDown: keys as never,
    onClick: (e: { currentTarget: { value: string; selectionStart: number | null } }) => update(e.currentTarget.value, e.currentTarget.selectionStart ?? 0),
    ...rest,
    onBlur: (e: never) => { window.setTimeout(() => setOpen(null), 120); onBlur?.(e); },
    'aria-autocomplete': 'list' as const,
    'aria-expanded': !!open && list.length > 0,
  };

  return (
    <div className="mention-wrap">
      {as === 'input' ? <input {...(shared as InputHTMLAttributes<HTMLInputElement>)} /> : <textarea {...(shared as TextareaHTMLAttributes<HTMLTextAreaElement>)} />}
      {open && list.length > 0 && (
        <ul className="mention-list" role="listbox" aria-label="People you can tag">
          {list.map((c, i) => (
            <li key={c.id} role="option" aria-selected={i === sel} className={i === sel ? 'on' : ''}
              onMouseDown={(e) => { e.preventDefault(); pick(c); }} onMouseEnter={() => setSel(i)}>
              <Avatar name={c.name} src={c.avatar_url ?? null} id={c.id} size={28} />
              <span><b>{c.name}</b>{c.handle && <small> @{c.handle}</small>}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
});
