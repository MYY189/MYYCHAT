import { useEffect, useState } from 'react';
import { useMe } from '../contexts/AuthContext';
import { useKeys } from '../contexts/KeyContext';
import { b64, fingerprint, safetyNumber } from '../lib/crypto';
import { getPeerPublic } from '../lib/e2ee';
import { fingerprintPayload, isVerified, judgeScan, markVerified, safetyPayload, type ScanVerdict } from '../lib/safety';
import { Icon } from './Icon';
import { QrCode } from './qrLazy';
import { QrScanner } from './qrLazy';

function Digits({ value }: { value: string }) {
  return (
    <details className="digits-fallback">
      <summary>Can't scan? Compare numbers instead</summary>
      <div className="digits" aria-label={`Digits ${value}`}>
        {value.split(' ').map((g, i) => <span key={i}>{g}</span>)}
      </div>
    </details>
  );
}

export function OwnFingerprint() {
  const { pair } = useKeys();
  if (!pair) return <p className="muted">No key on this device.</p>;
  const fp = fingerprint(pair.publicKey);
  return (
    <div className="qr-block">
      <p className="muted small">Your key fingerprint</p>
      <QrCode value={fingerprintPayload(fp)} size={168} label="QR code of your key fingerprint" />
      <Digits value={fp} />
      <p className="muted small mono">{b64(pair.publicKey).slice(0, 24)}…</p>
    </div>
  );
}

/** Safety number for me + a peer, shown as a QR code. Scan the code on their phone (or let them scan yours) to confirm. */
export function SafetyNumber({ peerId, peerName }: { peerId: number; peerName: string }) {
  const me = useMe();
  const { pair } = useKeys();
  const [num, setNum] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [verdict, setVerdict] = useState<ScanVerdict | null>(null);
  const [verified, setVerified] = useState(false);

  useEffect(() => {
    let alive = true;
    setNum(null);
    setErr(null);
    setVerdict(null);
    if (!pair) return;
    getPeerPublic(peerId)
      .then((pk) => {
        if (!alive) return;
        const n = safetyNumber(pair.publicKey, pk);
        setNum(n);
        setVerified(isVerified(me.id, peerId, n));
      })
      .catch((e: Error) => alive && setErr(e.message));
    return () => {
      alive = false;
    };
  }, [peerId, pair, me.id]);

  const onScan = (text: string) => {
    setScanning(false);
    if (!num) return;
    const v = judgeScan(text, safetyPayload(num));
    setVerdict(v);
    if (v === 'match') {
      markVerified(me.id, peerId, num);
      setVerified(true);
    }
  };

  return (
    <div className="qr-block">
      <div className="qr-head">
        <p className="muted small grow">Safety code with {peerName}</p>
        {verified && <span className="chip ok">✓ Verified</span>}
      </div>
      {err ? <p className="field-error">{err}</p> : !num ? <p className="muted">Calculating…</p> : (
        <>
          <QrCode value={safetyPayload(num)} label={`QR safety code for your chat with ${peerName}`} />
          {scanning ? (
            <QrScanner onResult={onScan} onClose={() => setScanning(false)} />
          ) : (
            <button className="btn" onClick={() => { setVerdict(null); setScanning(true); }}>
              <Icon name="scan" size={18} /> Scan {peerName}'s code
            </button>
          )}
          {verdict === 'match' && <p className="scan-result ok" role="status">Match. Your chat with {peerName} is end-to-end encrypted with the right person.</p>}
          {verdict === 'mismatch' && <p className="scan-result bad" role="alert">The codes do not match. Do not trust this chat until you have checked in person.</p>}
          {verdict === 'foreign' && <p className="scan-result bad" role="alert">That is not a MYYCHAT safety code.</p>}
          <p className="muted small">Both of you see the same code. Scan each other's, or hold the phones side by side.</p>
          <Digits value={num} />
        </>
      )}
    </div>
  );
}
