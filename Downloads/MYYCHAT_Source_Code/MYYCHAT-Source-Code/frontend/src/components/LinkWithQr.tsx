import { useCallback, useEffect, useRef, useState } from 'react';
import nacl from 'tweetnacl';
import { authApi, keysApi } from '../api/endpoints';
import { ApiError, errMessage, setAccessToken } from '../api/client';
import type { AuthResult } from '../api/types';
import { b64 } from '../lib/crypto';
import { pairFromSecret, storeLocalSecret } from '../lib/keys';
import { linkPayload, openIdentity } from '../lib/linking';
import { QrCode } from './qrLazy';
import { Loading } from './Feedback';

type Phase = 'starting' | 'waiting' | 'finishing' | 'error';

/** New-device side of QR linking (shown on the Login page). Calls onDone with a normal login once the key is verified and stored. */
export function LinkWithQr({ onDone, onBack }: { onDone: (r: AuthResult) => void; onBack: () => void }) {
  const [phase, setPhase] = useState<Phase>('starting');
  const [payload, setPayload] = useState('');
  const [left, setLeft] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [round, setRound] = useState(0);
  const done = useRef(onDone);
  done.current = onDone;

  useEffect(() => {
    let alive = true;
    let timer = 0;
    const kp = nacl.box.keyPair(); // ephemeral: lives only in this effect
    setPhase('starting');
    setErr(null);
    (async () => {
      let start;
      try {
        start = await authApi.linkStart(b64(kp.publicKey), navigator.userAgent.includes('Mobi') ? 'New phone' : 'New browser');
      } catch (e) {
        if (!alive) return;
        setErr(e instanceof ApiError && e.status === 429 ? 'Too many codes were requested. Wait a few minutes and try again.' : errMessage(e));
        setPhase('error');
        return;
      }
      if (!alive) return;
      const expiresAt = Date.now() + start.expires_in * 1000;
      setPayload(linkPayload(start.code, kp.publicKey));
      setLeft(start.expires_in);
      setPhase('waiting');
      const poll = async () => {
        if (!alive) return;
        const remaining = Math.max(0, Math.round((expiresAt - Date.now()) / 1000));
        setLeft(remaining);
        if (remaining <= 0) return setRound((r) => r + 1); // expired: new code
        try {
          const r = await authApi.linkPoll(start.code, start.poll_secret);
          if (!alive) return;
          if (r.status === 'approved') {
            setPhase('finishing');
            try {
              const sk = openIdentity(r, kp.secretKey);
              setAccessToken(r.access);
              const server = await keysApi.me();
              const pair = pairFromSecret(sk);
              if (!server.public_key || server.public_key !== b64(pair.publicKey)) throw new Error('The received key does not match this account.');
              storeLocalSecret(r.user.id, sk); // stored like a restored key
              if (alive) done.current(r);
            } catch (e) {
              setAccessToken(null);
              void authApi.logout().catch(() => {});
              if (alive) {
                setErr(`Linking failed: ${errMessage(e)} Try again.`);
                setPhase('error');
              }
            }
            return;
          }
        } catch (e) {
          if (e instanceof ApiError && e.status === 404) return setRound((r) => r + 1);
          /* network hiccup: keep polling */
        }
        timer = window.setTimeout(() => void poll(), 2000);
      };
      timer = window.setTimeout(() => void poll(), 1500);
    })();
    return () => {
      alive = false;
      window.clearTimeout(timer);
      kp.secretKey.fill(0);
    };
  }, [round]);

  const copy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(payload);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      /* the text is selectable */
    }
  }, [payload]);

  return (
    <div className="stack link-qr">
      <h2>Link with QR code</h2>
      <ol className="hint link-steps">
        <li>On a device where you are signed in to MYYCHAT, open <b>Settings</b> and then <b>Linked devices</b>.</li>
        <li>Choose <b>Link a device</b> and scan this code.</li>
      </ol>
      {phase === 'starting' && <Loading />}
      {(phase === 'waiting' || phase === 'finishing') && payload && (
        <>
          <div className="link-qr-box"><QrCode value={payload} size={208} label="QR code to link this device" /></div>
          <p className="muted small link-status" role="status" aria-live="polite">
            {phase === 'finishing' ? 'Approved. Unlocking your key…' : `Waiting for approval… the code refreshes in ${left}s`}
          </p>
          <details className="link-fallback">
            <summary>Can&apos;t scan? Copy the code</summary>
            <code className="link-payload" data-testid="link-payload">{payload}</code>
            <button type="button" className="btn btn-sm" onClick={() => void copy()}>{copied ? 'Copied' : 'Copy code'}</button>
            <span className="hint">Paste it in Settings, Linked devices, Link a device on your signed-in device.</span>
          </details>
          <p className="hint">Your encryption key goes straight from your other device to this one, sealed so the server cannot read it. No passphrase is needed.</p>
        </>
      )}
      {err && <p className="field-error" role="alert">{err}</p>}
      <div className="row">
        <button type="button" className="btn" onClick={onBack}>Back</button>
        {phase === 'error' && <button type="button" className="btn btn-primary grow" onClick={() => setRound((r) => r + 1)}>Try again</button>}
      </div>
    </div>
  );
}
