import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useContacts } from '../contexts/ContactsContext';
import { useRealtime } from '../contexts/RealtimeContext';
import { useToast } from '../contexts/ToastContext';
import { Avatar } from './Avatar';
import { Icon } from './Icon';
import { Empty, RowSkeleton } from './Feedback';
import { FindPeople } from './FindPeople';
import { ConfirmDialog } from './ConfirmDialog';

export function ContactsPanel() {
  const c = useContacts();
  const rt = useRealtime();
  const toast = useToast();
  const nav = useNavigate();
  const [find, setFind] = useState(false);
  const [q, setQ] = useState('');
  const [confirm, setConfirm] = useState<{ kind: 'remove' | 'block'; id: number; name: string } | null>(null);

  const message = async (id: number) => {
    try {
      const conv = await rt.openDirect(id);
      nav(`/chats/${conv.id}`);
    } catch (e) {
      toast.error(e);
    }
  };

  const needle = q.trim().toLowerCase();
  // Local numbers start with a trunk "0" (0300...) that is not part of the stored +92300... form.
  const digits = needle.replace(/\D/g, '').replace(/^0+/, '');
  const shown = c.contacts.filter(({ user }) => {
    if (!needle) return true;
    return (
      user.name.toLowerCase().includes(needle) ||
      (user.email ?? '').toLowerCase().includes(needle) ||
      (digits.length >= 3 && (user.phone ?? '').replace(/\D/g, '').includes(digits))
    );
  });

  return (
    <div className="panel">
      <header className="panel-head">
        <h1>Contacts</h1>
        <div className="grow" />
        <button className="btn btn-primary" onClick={() => setFind(true)}><Icon name="plus" size={16} /> Find people</button>
      </header>
      {c.contacts.length > 0 && (
        <div className="panel-search">
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search name, phone or email"
            aria-label="Search your contacts"
          />
        </div>
      )}
      <div className="scroll">
        {!c.loaded && <RowSkeleton />}
        {c.loaded && c.contacts.length === 0 && (
          <Empty icon="users" title="No contacts yet" action={<button className="btn btn-primary" onClick={() => setFind(true)}>Find people</button>}>
            Search by phone number with country code, or by email.
          </Empty>
        )}
        {c.loaded && c.contacts.length > 0 && shown.length === 0 && (
          <p className="muted pad">No contact matches “{q}”. <button className="link" onClick={() => setFind(true)}>Find someone new</button></p>
        )}
        <ul className="rows plain">
          {shown.map(({ user }) => (
            <li key={user.id} className="user-row">
              <Avatar name={user.name} src={user.avatar_url} id={user.id} size={44} online={rt.presence[user.id]?.online} />
              <span className="row-main">
                <strong className="ellipsis">{user.name}</strong>
                <span className="muted ellipsis" title={[user.phone, user.email].filter(Boolean).join(' · ')}>{user.phone ?? user.email ?? user.about}</span>
              </span>
              <button className="icon-btn" aria-label={`Message ${user.name}`} title="Message" onClick={() => void message(user.id)}><Icon name="chat" /></button>
              <button className="icon-btn" aria-label={`Block ${user.name}`} title="Block" onClick={() => setConfirm({ kind: 'block', id: user.id, name: user.name })}><Icon name="ban" /></button>
              <button className="icon-btn" aria-label={`Remove ${user.name}`} title="Remove contact" onClick={() => setConfirm({ kind: 'remove', id: user.id, name: user.name })}><Icon name="trash" /></button>
            </li>
          ))}
        </ul>
        {c.blocked.length > 0 && (
          <>
            <h2 className="section-title">Blocked</h2>
            <ul className="rows plain">
              {c.blocked.map((u) => (
                <li key={u.id} className="user-row">
                  <Avatar name={u.name} src={u.avatar_url} id={u.id} size={40} />
                  <span className="row-main"><strong className="ellipsis">{u.name}</strong></span>
                  <button className="btn" onClick={() => void c.unblock(u.id).catch(() => {})}>Unblock</button>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
      {find && <FindPeople onClose={() => setFind(false)} />}
      {confirm && (
        <ConfirmDialog
          title={confirm.kind === 'block' ? `Block ${confirm.name}?` : `Remove ${confirm.name}?`}
          body={confirm.kind === 'block' ? 'They will no longer be able to message or call you, and they are removed from your contacts.' : 'They will be removed from your contact list. Existing chats stay.'}
          confirmLabel={confirm.kind === 'block' ? 'Block' : 'Remove'}
          danger
          onClose={() => setConfirm(null)}
          onConfirm={() => (confirm.kind === 'block' ? c.block(confirm.id) : c.remove(confirm.id)).catch(() => {})}
        />
      )}
    </div>
  );
}
