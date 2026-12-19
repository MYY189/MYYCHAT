import { useState, type FormEvent } from 'react';
import { meApi } from '../api/endpoints';
import { errMessage } from '../api/client';
import { useAuth } from '../contexts/AuthContext';
import { Dialog } from './Dialog';
import { COUNTRIES, E164, lsGet, lsSet, toE164 } from '../lib/util';

/** Shown once, right after a new person signs in: adding a phone number is optional and can be skipped. */
export function PhonePrompt() {
  const { user, setUser } = useAuth();
  const [dial, setDial] = useState(lsGet('myy.find.dial') || '+92');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  if (!user || user.phone || user.phone_prompt_done) return null;

  const finish = async (save: boolean) => {
    setErr(null);
    let value = '';
    if (save) {
      value = toE164(phone, dial);
      if (!E164.test(value)) return setErr('Enter a valid phone number, for example 300 1234567.');
    }
    setBusy(true);
    try {
      setUser(await meApi.update(save ? { phone: value, phone_prompt_done: true } : { phone_prompt_done: true }));
      if (save) lsSet('myy.find.dial', dial);
    } catch (x) {
      setErr(errMessage(x));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog title="Add your phone number?" dismissable={false}>
      <form className="stack" noValidate onSubmit={(e: FormEvent) => { e.preventDefault(); void finish(true); }}>
        <p className="muted">
          This is optional. A phone number lets friends find you by number. You can leave it out and still use MYYCHAT with your email, and you can add or change it later in Settings.
        </p>
        <label className="field">
          <span>Phone number</span>
          <div className="phone-row">
            <select aria-label="Country code" value={dial} onChange={(e) => setDial(e.target.value)}>
              {COUNTRIES.map((c) => <option key={c.code} value={c.dial}>{c.code} {c.dial}</option>)}
            </select>
            <input type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="300 1234567" autoComplete="tel-national" />
          </div>
          <small className="muted">Only people allowed by your privacy settings can search for it.</small>
        </label>
        {err && <p className="field-error" role="alert">{err}</p>}
        <button className="btn btn-primary" disabled={busy || !phone.trim()}>{busy ? 'Saving…' : 'Save number'}</button>
        <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void finish(false)}>Skip for now</button>
      </form>
    </Dialog>
  );
}
