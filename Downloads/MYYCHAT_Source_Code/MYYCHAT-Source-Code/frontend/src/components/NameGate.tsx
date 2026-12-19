import { useState, type FormEvent } from 'react';
import { meApi } from '../api/endpoints';
import { errMessage } from '../api/client';
import { useAuth } from '../contexts/AuthContext';
import { Dialog } from './Dialog';
import { clearNameStep } from '../lib/nameStep';

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;
export const cleanName = (v: string) => v.replace(CONTROL, ' ').replace(/\s+/g, ' ').trim();

/** Shown once after a new account signs in, before anything else: confirm the name people will see. */
export function NameGate() {
  const { user, setUser, logout } = useAuth();
  const [name, setName] = useState(user?.name ?? '');
  const returning = !!user?.name_prompt_done;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const clean = cleanName(name);
    if (!clean) return setErr('Enter the name people should call you.');
    if (clean.length > 60) return setErr('Use 60 characters or fewer.');
    setErr(null);
    setBusy(true);
    try {
      const u = clean === user?.name && user?.name_prompt_done ? user : await meApi.update({ name: clean, name_prompt_done: true });
      clearNameStep();
      setUser({ ...u });
    } catch (x) {
      setErr(errMessage(x));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="center-fill">
      <Dialog title={returning ? 'Confirm your name' : 'What should people call you?'} dismissable={false}>
        <form className="stack" noValidate onSubmit={(e) => void submit(e)}>
          <p className="muted">{returning ? `Welcome back${user?.name ? ', ' + user.name.split(' ')[0] : ''}. Keep your name or change it before you continue. ` : ''}This is the name your contacts and group members see. You can change it any time in Settings.</p>
          <label className="field">
            <span>Your name</span>
            <input
              value={name}
              onChange={(e) => { setName(e.target.value); setErr(null); }}
              maxLength={80}
              autoComplete="name"
              autoFocus
              aria-invalid={err ? true : undefined}
              aria-describedby={err ? 'name-err' : undefined}
              onFocus={(e) => e.currentTarget.select()}
            />
          </label>
          {err && <p className="field-error" id="name-err" role="alert">{err}</p>}
          <button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Continue'}</button>
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void logout()}>Use a different account</button>
        </form>
      </Dialog>
    </div>
  );
}
