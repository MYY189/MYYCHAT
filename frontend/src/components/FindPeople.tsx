import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { usersApi } from '../api/endpoints';
import { errMessage } from '../api/client';
import type { UserPublic } from '../api/types';
import { useContacts } from '../contexts/ContactsContext';
import { useRealtime } from '../contexts/RealtimeContext';
import { useToast } from '../contexts/ToastContext';
import { COUNTRIES, E164, lsGet, lsSet, toE164 } from '../lib/util';
import { Avatar } from './Avatar';
import { Dialog } from './Dialog';

type Mode = 'phone' | 'email';
const EMAIL_RE = /^\S+@\S+\.\S+$/;

export function FindPeople({ onClose }: { onClose: () => void }) {
  const [mode, setMode] = useState<Mode>((lsGet('myy.find.mode') as Mode) || 'phone');
  const [dial, setDial] = useState(lsGet('myy.find.dial') || '+92');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [res, setRes] = useState<UserPublic[] | null>(null);
  const [added, setAdded] = useState<Set<number>>(new Set());
  const contacts = useContacts();
  const rt = useRealtime();
  const toast = useToast();
  const nav = useNavigate();

  const pickMode = (m: Mode) => {
    setMode(m);
    lsSet('myy.find.mode', m);
    setErr(null);
    setRes(null);
  };

  const search = async (e: FormEvent) => {
    e.preventDefault();
    setErr(null);
    setRes(null);
    try {
      let r;
      if (mode === 'email') {
        const v = email.trim().toLowerCase();
        if (!EMAIL_RE.test(v)) return setErr('Enter the full email address, like name@example.com.');
        setBusy(true);
        r = await usersApi.searchEmail(v);
      } else {
        const p = toE164(phone, dial);
        if (!E164.test(p)) return setErr('That phone number does not look right. Check the country code and the digits.');
        setBusy(true);
        r = await usersApi.searchPhone(p);
      }
      setRes(r.results);
    } catch (x) {
      setErr(errMessage(x));
    } finally {
      setBusy(false);
    }
  };

  const addContact = async (u: UserPublic) => {
    try {
      await contacts.add(u.id);
      setAdded((s) => new Set(s).add(u.id));
    } catch {
      /* the contacts context already shows the error */
    }
  };

  const message = async (u: UserPublic) => {
    try {
      const c = await rt.openDirect(u.id);
      onClose();
      nav(`/chats/${c.id}`);
    } catch (x) {
      toast.error(x);
    }
  };

  const canSearch = mode === 'email' ? email.trim().length > 0 : phone.replace(/\D/g, '').length > 0;

  return (
    <Dialog title="Find people" onClose={onClose}>
      <div className="seg" role="tablist" aria-label="Search by">
        <button type="button" role="tab" aria-selected={mode === 'phone'} className={mode === 'phone' ? 'on' : ''} onClick={() => pickMode('phone')}>Phone number</button>
        <button type="button" role="tab" aria-selected={mode === 'email'} className={mode === 'email' ? 'on' : ''} onClick={() => pickMode('email')}>Email</button>
      </div>
      <form onSubmit={(e) => void search(e)} className="stack" noValidate>
        {mode === 'phone' ? (
          <label className="field">
            <span>Phone number</span>
            <div className="phone-row">
              <select
                aria-label="Country code"
                value={dial}
                onChange={(e) => {
                  setDial(e.target.value);
                  lsSet('myy.find.dial', e.target.value);
                }}
              >
                {COUNTRIES.map((c) => (
                  <option key={c.code} value={c.dial}>{c.code} {c.dial}</option>
                ))}
              </select>
              <input
                type="tel"
                inputMode="tel"
                autoFocus
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="300 1234567"
                autoComplete="off"
              />
            </div>
            <small className="muted">Type it the way you dial it, or start with + to use another country code.</small>
          </label>
        ) : (
          <label className="field">
            <span>Email address</span>
            <input type="email" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" autoComplete="off" />
          </label>
        )}
        {err && <p className="field-error" role="alert">{err}</p>}
        <button className="btn btn-primary" disabled={busy || !canSearch}>{busy ? 'Searching…' : 'Search'}</button>
      </form>
      {res && res.length === 0 && <p className="muted">No one found. They may not have an account yet, or they keep this detail private.</p>}
      <ul className="rows plain find-results">
        {res?.map((u) => {
          const isContact = u.is_contact || contacts.isContact(u.id) || added.has(u.id);
          return (
            <li key={u.id} className="user-row">
              <Avatar name={u.name} src={u.avatar_url} id={u.id} size={44} />
              <span className="row-main">
                <strong>{u.name}</strong>
                <span className="muted ellipsis">{u.about}</span>
              </span>
              <span className="row-actions">
  {isContact ? <span className="chip">✓ In contacts</span> : <button className="btn" onClick={() => void addContact(u)}>Add contact</button>}
                <button className="btn btn-primary" onClick={() => void message(u)}>Message</button>
              </span>
            </li>
          );
        })}
      </ul>
    </Dialog>
  );
}
