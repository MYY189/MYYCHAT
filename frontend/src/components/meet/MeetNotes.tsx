import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Icon } from '../Icon';
import { fmtTime } from '../../lib/util';

export interface MeetNote { id: number; user_id: number; name: string; text: string; at: string; edited: boolean }

interface Props {
  notes: MeetNote[];
  locked: boolean;
  meId: number;
  isMod: boolean;
  onAdd: (text: string) => void;
  onEdit: (id: number, text: string) => void;
  onDelete: (id: number) => void;
  onLock: (locked: boolean) => void;
  onDownload: () => void;
  onSaveMine: () => void;
}

/** Shared notes for everyone in the meeting: short entries with the author's name, live for all. */
export function MeetNotes({ notes, locked, meId, isMod, onAdd, onEdit, onDelete, onLock, onDownload, onSaveMine }: Props) {
  const [text, setText] = useState('');
  const [editing, setEditing] = useState<{ id: number; text: string } | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const canWrite = !locked || isMod;

  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [notes.length]);

  const add = (e: FormEvent) => {
    e.preventDefault();
    const t = text.trim();
    if (!t) return;
    onAdd(t);
    setText('');
  };

  return (
    <div className="side-chat meet-notes">
      <div className="notes-tools">
        <button type="button" className="btn btn-sm" disabled={!notes.length} onClick={onDownload}><Icon name="download" size={14} /> Download</button>
        <button type="button" className="btn btn-sm" disabled={!notes.length} onClick={onSaveMine}><Icon name="note" size={14} /> Save to my notes</button>
        {isMod && (
          <button type="button" className={`btn btn-sm${locked ? ' on' : ''}`} aria-pressed={locked} onClick={() => onLock(!locked)}>
            <Icon name="lock" size={14} /> {locked ? 'Unlock notes' : 'Lock notes'}
          </button>
        )}
      </div>
      {locked && <p className="hint pad" role="status">The host has locked the notes{isMod ? '' : ': you can read them but not add'}.</p>}
      <div className="side-scroll chat-log" aria-live="polite">
        {notes.length === 0 && <p className="hint">Notes written here are shared with everyone in the meeting and can be downloaded. They are not end-to-end encrypted.</p>}
        {notes.map((n) => {
          const own = n.user_id === meId;
          return (
            <div key={n.id} className={`mchat note${own ? ' mine' : ''}`}>
              <div className="mchat-meta"><b>{own ? 'You' : n.name}</b> <time>{fmtTime(n.at)}</time>{n.edited && <em> edited</em>}</div>
              {editing?.id === n.id ? (
                <form className="note-edit" onSubmit={(e) => { e.preventDefault(); if (editing.text.trim()) onEdit(n.id, editing.text.trim()); setEditing(null); }}>
                  <textarea value={editing.text} onChange={(e) => setEditing({ id: n.id, text: e.target.value })} maxLength={2000} rows={3} aria-label="Edit note" autoFocus />
                  <div className="row"><button className="btn btn-sm btn-primary">Save</button><button type="button" className="btn btn-sm" onClick={() => setEditing(null)}>Cancel</button></div>
                </form>
              ) : (
                <p>{n.text}</p>
              )}
              {editing?.id !== n.id && (own || isMod) && (
                <div className="note-actions">
                  {own && canWrite && <button type="button" className="link-btn" aria-label={`Edit note by ${n.name}`} onClick={() => setEditing({ id: n.id, text: n.text })}>Edit</button>}
                  <button type="button" className="link-btn" aria-label={`Remove note by ${n.name}`} onClick={() => onDelete(n.id)}>Remove</button>
                </div>
              )}
            </div>
          );
        })}
        <div ref={end} />
      </div>
      <form className="chat-form" onSubmit={add}>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder={canWrite ? 'Add a note for everyone' : 'Notes are locked'} aria-label="Add a note for everyone" maxLength={2000} disabled={!canWrite} />
        <button className="icon-btn primary" aria-label="Add note" disabled={!text.trim() || !canWrite}><Icon name="plus" /></button>
      </form>
    </div>
  );
}

export function notesToText(title: string, code: string, notes: MeetNote[]): string {
  return [`${title || 'Meeting'} (${code}): shared notes`, '', ...notes.map((n) => `[${fmtTime(n.at)}] ${n.name}: ${n.text}`), ''].join('\n');
}
