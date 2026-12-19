import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { authApi } from '../api/endpoints';
import type { AuthConfig, LinkPreview, SessionInfo } from '../api/types';
import { useAuth } from '../contexts/AuthContext';
import { useKeys } from '../contexts/KeyContext';
import { useToast } from '../contexts/ToastContext';
import { errMessage } from '../api/client';
import { fmtDateTime } from '../lib/util';
import { parseLinkPayload, sealIdentity } from '../lib/linking';
import { ConfirmDialog } from './ConfirmDialog';
import { Dialog } from './Dialog';
import { QrScanner } from './qrLazy';
import { Icon } from './Icon';

type Step = { kind: 'scan' } | { kind: 'confirm'; code: string; publicKey: string; info: LinkPreview } | { kind: 'done' };

function LinkDialog({ onClose, onLinked }: { onClose: () => void; onLinked: () => void }) {
  const keys = useKeys();
  const [step, setStep] = useState<Step>({ kind: 'scan' });
  const [text, setText] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const lookup = useCallback(async (raw: string) => {
    const p = parseLinkPayload(raw);
    if (!p) return setErr('That is not a MYYCHAT link code. Scan the QR code shown on the new device.');
    setBusy(true);
    setErr(null);
    try {
      const info = await authApi.linkPreview(p.code);
      if (info.public_key !== p.publicKey) throw new Error('The code does not match the request. Start again on the new device.');
      setStep({ kind: 'confirm', code: p.code, publicKey: p.publicKey, info });
    } catch (e) {
      setErr(errMessage(e));
    } finally {
      setBusy(false);
    }
  }, []);

  const approve = async () => {
    if (step.kind !== 'confirm' || !keys.pair) return;
    setBusy(true);
    setErr(null);
    try {
      await authApi.linkApprove(step.code, sealIdentity(keys.pair.secretKey, step.publicKey));
      setStep({ kind: 'done' });
      onLinked();
    } catch (e) {
      setErr(errMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void lookup(text);
  };

  return (
    <Dialog title="Link a device" onClose={onClose}>
      {step.kind === 'scan' && (
        <div className="stack link-dialog">
          <p className="hint">On the new device choose <b>Link with QR code</b> on the sign-in page, then scan the code it shows.</p>
          <QrScanner onResult={(t) => void lookup(t)} onClose={onClose} />
          <form className="stack" onSubmit={submit}>
            <label className="field">
              <span>Or paste the code</span>
              <input value={text} onChange={(e) => setText(e.target.value)} placeholder="myy-link:…" autoComplete="off" spellCheck={false} />
            </label>
            <button className="btn btn-primary" disabled={busy || !text.trim()}>{busy ? 'Checking…' : 'Continue'}</button>
          </form>
          {err && <p className="field-error" role="alert">{err}</p>}
        </div>
      )}
      {step.kind === 'confirm' && (
        <div className="stack link-dialog">
          <p>Link <b className="link-label">{step.info.device_label || 'a new device'}</b>{step.info.ip ? <> ({step.info.ip})</> : null} to your account?</p>
          <p className="hint warn">It will get your encryption key and can read all your chats. Only continue if you are holding that device and it is showing this code right now.</p>
          {err && <p className="field-error" role="alert">{err}</p>}
          <div className="row">
            <button className="btn" onClick={onClose}>Cancel</button>
            <button className="btn btn-primary grow" disabled={busy || !keys.pair} onClick={() => void approve()}>{busy ? 'Linking…' : 'Link this device'}</button>
          </div>
        </div>
      )}
      {step.kind === 'done' && (
        <div className="stack link-dialog">
          <p className="pill ok"><Icon name="check" size={14} /> Device approved</p>
          <p className="hint">The new device will sign in within a few seconds.</p>
          <button className="btn btn-primary" onClick={onClose}>Done</button>
        </div>
      )}
    </Dialog>
  );
}

/** Body of Settings > Linked devices: explanation, "Link a device" and the signed-in device list. */
export function LinkedDevices() {
  const toast = useToast();
  const nav = useNavigate();
  const { logout } = useAuth();
  const [sessions, setSessions] = useState<SessionInfo[] | null>(null);
  const [cfg, setCfg] = useState<AuthConfig | null>(null);
  const [open, setOpen] = useState(false);
  const [confirmAll, setConfirmAll] = useState(false);

  const load = useCallback(async () => {
    try {
      setSessions(await authApi.sessions());
    } catch (e) {
      toast.error(e);
    }
  }, [toast]);
  useEffect(() => {
    void load();
    authApi.config().then(setCfg).catch(() => {});
  }, [load]);

  return (
    <div className="linked-devices">
      <p className="hint">You can be signed in on up to {cfg?.max_devices ?? 3} devices at once ({sessions?.length ?? '…'} in use). All of them use the same encryption key, so your chats and notes look the same everywhere. Link a new device with a QR code, no passphrase needed, or sign in with an email code and your backup passphrase. Signing in on one more device signs out the one used least recently.</p>
      <div><button type="button" className="btn btn-primary" onClick={() => setOpen(true)}><Icon name="qr" size={16} /> Link a device</button></div>
      {!sessions ? <p className="hint">Loading...</p> : (
        <ul className="session-list">
          {sessions.map((s) => (
            <li key={s.id}>
              <div className="grow">
                <b>{s.device || 'Unknown device'}</b>{s.current && <span className="pill ok">This device</span>}
                <small>{s.ip} · last active {fmtDateTime(s.last_used_at)}</small>
              </div>
              {!s.current && <button className="btn btn-sm" onClick={async () => { try { await authApi.revokeSession(s.id); await load(); } catch (x) { toast.error(x); } }}>Revoke</button>}
            </li>
          ))}
        </ul>
      )}
      <button className="btn" onClick={() => setConfirmAll(true)}>Log out everywhere</button>
      {open && <LinkDialog onClose={() => { setOpen(false); void load(); }} onLinked={() => window.setTimeout(() => void load(), 4000)} />}
      {confirmAll && (
        <ConfirmDialog title="Log out everywhere?" body="Every device, including this one, will be signed out." confirmLabel="Log out everywhere" danger
          onConfirm={async () => { try { await authApi.logoutAll(); } catch (x) { toast.error(x); return; } await logout(); nav('/login'); }} onClose={() => setConfirmAll(false)} />
      )}
    </div>
  );
}
