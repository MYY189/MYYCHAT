import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useContacts } from '../contexts/ContactsContext';
import { useRealtime } from '../contexts/RealtimeContext';
import { errMessage } from '../api/client';
import { Avatar } from './Avatar';
import { Dialog } from './Dialog';

export function NewGroup({ onClose }: { onClose: () => void }) {
  const { contacts } = useContacts();
  const rt = useRealtime();
  const nav = useNavigate();
  const [name, setName] = useState('');
  const [sel, setSel] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !sel.length) return;
    setBusy(true);
    setErr(null);
    try {
      const c = await rt.createGroup(name.trim(), sel);
      onClose();
      nav(`/chats/${c.id}`);
    } catch (x) {
      setErr(errMessage(x));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog title="New group" onClose={onClose}>
      <form onSubmit={(e) => void submit(e)} className="stack">
        <label className="field">
          <span>Group name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required />
        </label>
        <fieldset className="pick">
          <legend>Members ({sel.length} selected)</legend>
          {contacts.length === 0 && <p className="muted">Add contacts first, then you can group them.</p>}
          {contacts.map(({ user }) => (
            <label key={user.id} className="pick-row">
              <input type="checkbox" checked={sel.includes(user.id)} onChange={(e) => setSel((s) => (e.target.checked ? [...s, user.id] : s.filter((x) => x !== user.id)))} />
              <Avatar name={user.name} src={user.avatar_url} id={user.id} size={32} />
              <span>{user.name}</span>
            </label>
          ))}
        </fieldset>
        {err && <p className="field-error" role="alert">{err}</p>}
        <button className="btn btn-primary" disabled={busy || !name.trim() || !sel.length}>{busy ? 'Creating…' : 'Create group'}</button>
      </form>
    </Dialog>
  );
}
