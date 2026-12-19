import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useNotes } from '../contexts/NotesContext';
import { useToast } from '../contexts/ToastContext';
import { noteTitle } from '../lib/notes';
import { fmtDay, fmtTime } from '../lib/util';
import { ConfirmDialog } from './ConfirmDialog';
import { Empty, RowSkeleton } from './Feedback';
import { Icon } from './Icon';

export function NotesPanel({ activeId }: { activeId: number | null }) {
  const { notes, loaded, create, removeAll } = useNotes();
  const toast = useToast();
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const [wipe, setWipe] = useState(false);
  const [busy, setBusy] = useState(false);

  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    return t ? notes.filter((n) => `${n.title}\n${n.body}`.toLowerCase().includes(t)) : notes;
  }, [notes, q]);

  const add = async () => {
    if (busy) return;
    setBusy(true);
    const n = await create();
    setBusy(false);
    if (n) nav(`/notes/${n.id}`);
  };

  return (
    <div className="panel">
      <header className="panel-head">
        <h1>Notes</h1>
        <div className="grow" />
        {notes.length > 0 && <button className="icon-btn" aria-label="Delete all notes" title="Delete all notes" onClick={() => setWipe(true)}><Icon name="trash" /></button>}
        <button className="btn btn-primary" onClick={() => void add()} disabled={busy}><Icon name="plus" size={16} /> New note</button>
      </header>
      <div className="panel-search">
        <input type="search" placeholder="Search notes" aria-label="Search notes" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <ul className="rows" aria-label="Notes">
        {!loaded && <li><RowSkeleton /></li>}
        {loaded && list.length === 0 && (
          <li>
            <Empty icon={q ? 'search' : 'note'} title={q ? 'No matches' : 'No notes yet'} action={!q ? <button className="btn btn-primary" onClick={() => void add()}>Write a note</button> : undefined}>
              {!q && 'Notes are private. They are encrypted on this device before they are saved.'}
            </Empty>
          </li>
        )}
        {list.map((n) => {
          const iso = n.updated_at;
          const when = fmtDay(iso) === 'Today' ? fmtTime(iso) : fmtDay(iso);
          const snippet = n.failed ? 'Unable to decrypt this note on this device' : (n.title.trim() ? n.body : n.body.split('\n').slice(1).join(' ')).replace(/\s+/g, ' ').trim();
          return (
            <li key={n.id}>
              <button className={`row-item note-row ${activeId === n.id ? 'active' : ''}`} onClick={() => nav(`/notes/${n.id}`)} aria-current={activeId === n.id ? 'true' : undefined}>
                <span className="row-main">
                  <span className="row-top">
                    <strong className="ellipsis">{n.failed ? 'Locked note' : noteTitle(n)}</strong>
                    <time>{when}</time>
                  </span>
                  <span className="row-bot">
                    <span className="ellipsis muted">{snippet || 'No additional text'}</span>
                    {n.pinned && <Icon name="pinFill" size={14} className="muted" />}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {wipe && (
        <ConfirmDialog
          title="Delete all notes?"
          body={`This permanently deletes all ${notes.length} of your notes. It cannot be undone.`}
          confirmLabel="Delete all"
          danger
          onClose={() => setWipe(false)}
          onConfirm={async () => {
            await removeAll();
            toast.success('All notes deleted');
            nav('/notes');
          }}
        />
      )}
    </div>
  );
}
