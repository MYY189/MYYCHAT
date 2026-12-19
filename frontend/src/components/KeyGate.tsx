import { useState, type FormEvent, type ReactNode } from 'react';
import { useKeys } from '../contexts/KeyContext';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { Dialog } from './Dialog';
import { Loading } from './Feedback';
import { Icon } from './Icon';
import { PhonePrompt } from './PhonePrompt';
import { authApi } from '../api/endpoints';
import { loadFromDrive, parseBackupFile, requestDriveToken } from '../lib/driveBackup';
import type { KeyBackup } from '../lib/crypto';

/** Blocks the app until an identity key is available on this device. */
export function KeyGate({ children }: { children: ReactNode }) {
  const keys = useKeys();
  const { logout, user } = useAuth();
  const toast = useToast();
  const [pass, setPass] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [confirmFresh, setConfirmFresh] = useState(false);
  const [alt, setAlt] = useState<{ backup: KeyBackup; from: string } | null>(null);
  const [driveBusy, setDriveBusy] = useState(false);

  if (keys.state === 'ready') return <>{children}{!user?.phone_required && <PhonePrompt />}</>;
  if (keys.state === 'loading') return <Loading label="Setting up encryption" />;
  if (keys.state === 'error') {
    return (
      <div className="center-fill col">
        <p className="field-error">{keys.error ?? 'Could not set up encryption.'}</p>
        <button className="btn btn-primary" onClick={keys.retry}>Try again</button>
      </div>
    );
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await keys.restore(pass, alt?.backup);
      toast.success('Encryption key restored');
    } catch (x) {
      setErr(x instanceof Error ? x.message : 'Could not restore the key');
    } finally {
      setBusy(false);
    }
  };

  const fromDrive = async () => {
    setDriveBusy(true);
    setErr(null);
    try {
      const cfg = await authApi.config();
      const found = await loadFromDrive(await requestDriveToken(cfg.google_client_id));
      if (!found) throw new Error('No MYYCHAT backup was found in this Google Drive.');
      setAlt({ backup: found.backup, from: 'Google Drive' });
    } catch (x) {
      setErr(x instanceof Error ? x.message : 'Could not read Google Drive');
    } finally {
      setDriveBusy(false);
    }
  };
  const fromFile = async (file: File | undefined) => {
    if (!file) return;
    setErr(null);
    try {
      setAlt({ backup: parseBackupFile(await file.text()).backup, from: 'the backup file' });
    } catch (x) {
      setErr(x instanceof Error ? x.message : 'Could not read the file');
    }
  };

  const canAsk = keys.hasBackup || !!alt;
  return (
    <div className="center-fill">
      <Dialog title="Restore your encryption key" dismissable={false}>
        <p className="muted">
          Your messages are end-to-end encrypted. This device does not hold your private key yet.
          {canAsk
            ? ` Enter the backup passphrase you chose${alt ? ` to unlock the copy from ${alt.from}` : ''}. Your old messages and notes will open on this device.`
            : ' Restore it from a backup copy, or open MYYCHAT on a device that is already signed in and create a backup in Settings first.'}
        </p>
        {!alt && (
          <div className="row wrap keygate-actions">
            <button type="button" className="btn" disabled={driveBusy} onClick={() => void fromDrive()}>
              <Icon name="cloud" size={16} /> {driveBusy ? 'Opening Google…' : 'Restore from Google Drive'}
            </button>
            <label className="btn">
              <Icon name="doc" size={16} /> Choose backup file
              <input type="file" accept="application/json,.json" hidden onChange={(e) => void fromFile(e.target.files?.[0])} />
            </label>
          </div>
        )}
        {!canAsk && err && <p className="field-error" role="alert">{err}</p>}
        {canAsk && (
          <form onSubmit={(e) => void submit(e)} className="stack">
            <label className="field">
              <span>Backup passphrase</span>
              <input type="password" value={pass} onChange={(e) => setPass(e.target.value)} autoComplete="current-password" required />
            </label>
            {err && <p className="field-error" role="alert">{err}</p>}
            <button className="btn btn-primary" disabled={busy || !pass}>{busy ? 'Restoring…' : 'Restore key'}</button>
          </form>
        )}
        <hr />
        {!confirmFresh ? (
          <button className="btn btn-ghost" onClick={() => setConfirmFresh(true)}>
            <Icon name="refresh" size={16} /> Start with a new key instead
          </button>
        ) : (
          <div className="stack">
            <p className="field-error">
              A new key replaces the old one. Past messages encrypted to the old key will stay unreadable and your contacts will see a changed safety number.
            </p>
            <div className="row">
              <button className="btn" onClick={() => setConfirmFresh(false)}>Cancel</button>
              <button
                className="btn btn-danger"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await keys.startFresh();
                  } catch (x) {
                    toast.error(x);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Replace my key
              </button>
            </div>
          </div>
        )}
        <button className="btn btn-ghost" onClick={() => void logout()}>Log out</button>
      </Dialog>
    </div>
  );
}
