import { useEffect, useState, type FormEvent } from 'react';
import { authApi } from '../api/endpoints';
import { errMessage } from '../api/client';
import type { Me } from '../api/types';
import { OtpField } from './OtpField';
import { COUNTRIES, E164, lsGet, lsSet, toE164 } from '../lib/util';

/** Splits +923001234567 into its country code and the rest, so a saved number can be shown again. */
function splitPhone(p: string | null | undefined): { dial: string; national: string } {
  if (!p) return { dial: lsGet('myy.find.dial') || '+92', national: '' };
  const hit = [...COUNTRIES].sort((a, b) => b.dial.length - a.dial.length).find((c) => p.startsWith(c.dial));
  return hit ? { dial: hit.dial, national: p.slice(hit.dial.length) } : { dial: '+92', national: p.replace(/^\+/, '') };
}

/** Two steps: type the number, then type the 6 digit code that was texted to it. */
export function PhoneVerify({ initialPhone, onDone, onCancel }: { initialPhone?: string | null; onDone: (me: Me) => void; onCancel?: () => void }) {
  const start = splitPhone(initialPhone);
  const [dial, setDial] = useState(start.dial);
  const [national, setNational] = useState(start.national);
  const [step, setStep] = useState<'number' | 'code'>('number');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [wait, setWait] = useState(0);
  const phone = toE164(national, dial);

  useEffect(() => {
    if (wait <= 0) return;
    const t = window.setTimeout(() => setWait((w) => w - 1), 1000);
    return () => window.clearTimeout(t);
  }, [wait]);

  const send = async (e?: FormEvent) => {
    e?.preventDefault();
    setErr(null);
    if (!E164.test(phone)) return setErr('Enter a valid phone number, for example 300 1234567.');
    setBusy(true);
    try {
      await authApi.phoneStart(phone);
      lsSet('myy.find.dial', dial);
      setStep('code');
      setCode('');
      setWait(30);
    } catch (x) {
      setErr(errMessage(x));
    } finally {
      setBusy(false);
    }
  };

  const verify = async (e: FormEvent) => {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      onDone(await authApi.phoneVerify(phone, code.trim()));
    } catch (x) {
      setErr(errMessage(x));
    } finally {
      setBusy(false);
    }
  };

  if (step === 'code') {
    return (
      <form className="stack" noValidate onSubmit={(e) => void verify(e)}>
        <p className="muted">We sent a 6-digit code by text message to <b>{phone}</b>. It expires in 5 minutes. Never share it with anyone.</p>
        <OtpField label="Phone code" value={code} onChange={(v) => { setCode(v); if (err) setErr(null); }} error={!!err} autoFocus />
        {err && <p className="field-error" role="alert">{err}</p>}
        <button className="btn btn-primary" disabled={busy || code.length !== 6}>{busy ? 'Checking…' : 'Confirm number'}</button>
        <div className="row-between">
          <button type="button" className="btn btn-ghost" disabled={busy || wait > 0} onClick={() => void send()}>{wait > 0 ? `Send again in ${wait}s` : 'Send a new code'}</button>
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => { setStep('number'); setErr(null); }}>Change number</button>
        </div>
      </form>
    );
  }
  return (
    <form className="stack" noValidate onSubmit={(e) => void send(e)}>
      <label className="field">
        <span>Phone number</span>
        <div className="phone-row">
          <select aria-label="Country code" value={dial} onChange={(e) => setDial(e.target.value)}>
            {COUNTRIES.map((c) => <option key={c.code} value={c.dial}>{c.code} {c.dial}</option>)}
          </select>
          <input type="tel" inputMode="tel" value={national} onChange={(e) => setNational(e.target.value)} placeholder="300 1234567" autoComplete="tel-national" aria-label="Phone number" />
        </div>
        <small className="muted">We text you a code to confirm the number is yours. Only people allowed by your privacy settings can search for it.</small>
      </label>
      {err && <p className="field-error" role="alert">{err}</p>}
      <button className="btn btn-primary" disabled={busy || !national.trim()}>{busy ? 'Sending…' : 'Send code'}</button>
      {onCancel && <button type="button" className="btn btn-ghost" disabled={busy} onClick={onCancel}>Cancel</button>}
    </form>
  );
}
