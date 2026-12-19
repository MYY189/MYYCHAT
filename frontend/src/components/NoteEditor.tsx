import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useNotes } from '../contexts/NotesContext';
import { useToast } from '../contexts/ToastContext';
import { fmtDateTime } from '../lib/util';
import { ConfirmDialog } from './ConfirmDialog';
import { Icon } from './Icon';
import { Loading } from './Feedback';

type Save = 'saved' | 'dirty' | 'saving' | 'error';

export function NoteEditor({ id }: { id: number }) {
  const { notes, loaded, update, setPinned, remove } = useNotes();
  const toast = useToast();
  const nav = useNavigate();
  const note = notes.find((n) => n.id === id);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [state, setState] = useState<Save>('saved');
  const [del, setDel] = useState(false);
  const seeded = useRef(false);
  const latest = useRef({ title: '', body: '' });
  const dirty = useRef(false);
  const timer = useRef<number | null>(null);
  const chain = useRef<Promise<void>>(Promise.resolve());
  const gone = useRef(false);

  useEffect(() => {
    if (note && !seeded.current && !note.failed) {
      seeded.current = true;
      setTitle(note.title);
      setBody(note.body);
      latest.current = { title: note.title, body: note.body };
    }
  }, [note]);

  const flush = useCallback(() => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = null;
    if (!dirty.current || gone.current) return chain.current;
    dirty.current = false;
    const p = { ...latest.current };
    setState('saving');
    chain.current = chain.current
      .then(() => update(id, p))
      .then(() => setState((s) => (dirty.current ? s : 'saved')))
      .catch((e) => {
        dirty.current = true;
        setState('error');
        toast.error(e);
      });
    return chain.current;
  }, [id, update, toast]);

  const edit = (t: string, b: string) => {
    latest.current = { title: t, body: b };
    dirty.current = true;
    setState('dirty');
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush(), 700);
  };

  // save pending edits when leaving; throw away a note that was never written in.
  // (React StrictMode runs a fake unmount/mount in dev, so the discard waits a tick and checks we really left.)
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      void flush();
      window.setTimeout(() => {
        const { title: t, body: b } = latest.current;
        if (mounted.current || !seeded.current || t.trim() || b.trim() || gone.current) return;
        gone.current = true;
        void chain.current.then(() => remove(id));
      }, 0);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (dirty.current) e.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);

  if (!note) {
    return loaded ? (
      <div className="center-fill col"><p className="muted">This note is not available.</p><button className="btn" onClick={() => nav('/notes')}>Back to notes</button></div>
    ) : <Loading />;
  }
  if (note.failed) {
    return (
      <div className="center-fill col">
        <Icon name="lock" />
        <p className="muted center-text">This note was encrypted with a different key, so it cannot be opened on this device. Restore your key backup to read it.</p>
        <button className="btn btn-danger" onClick={() => setDel(true)}>Delete this note</button>
        {del && <ConfirmDialog title="Delete note?" body="This permanently deletes the note." confirmLabel="Delete" danger onClose={() => setDel(false)} onConfirm={async () => { gone.current = true; await remove(id); nav('/notes'); }} />}
      </div>
    );
  }

  const label = { saved: 'Saved', dirty: 'Unsaved changes', saving: 'Saving…', error: 'Could not save. Retrying on your next edit' }[state];
  return (
    <section className="note-editor" aria-label="Note">
      <header className="chat-head">
        <button className="icon-btn back-btn" aria-label="Back to notes" onClick={() => nav('/notes')}><Icon name="back" /></button>
        <span className={`save-state ${state}`} role="status">{label}</span>
        <div className="grow" />
        <button className={`icon-btn ${note.pinned ? 'on' : ''}`} aria-label={note.pinned ? 'Unpin note' : 'Pin note'} aria-pressed={note.pinned} title={note.pinned ? 'Unpin' : 'Pin to top'} onClick={() => void setPinned(id, !note.pinned)}><Icon name={note.pinned ? 'pinFill' : 'pin'} /></button>
        <button className="icon-btn" aria-label="Delete note" title="Delete" onClick={() => setDel(true)}><Icon name="trash" /></button>
      </header>
      <div className="note-body">
        <input className="note-title" aria-label="Note title" placeholder="Title" maxLength={120} value={title} onChange={(e) => { setTitle(e.target.value); edit(e.target.value, body); }} />
        <p className="muted small">Edited {fmtDateTime(note.updated_at)} · end-to-end encrypted, only you can read it</p>
        <textarea className="note-text" aria-label="Note text" placeholder="Start writing…" value={body} maxLength={20000} onChange={(e) => { setBody(e.target.value); edit(title, e.target.value); }} />
      </div>
      {del && (
        <ConfirmDialog
          title="Delete note?"
          body="This permanently deletes the note. It cannot be undone."
          confirmLabel="Delete"
          danger
          onClose={() => setDel(false)}
          onConfirm={async () => {
            gone.current = true;
            dirty.current = false;
            await remove(id);
            toast.success('Note deleted');
            nav('/notes');
          }}
        />
      )}
    </section>
  );
}
