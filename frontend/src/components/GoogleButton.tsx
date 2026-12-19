import { useEffect, useRef, useState } from 'react';
import { loadScript } from '../lib/util';
import { errMessage } from '../api/client';

export function GoogleButton({ clientId, onCredential }: { clientId: string; onCredential: (credential: string) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const [err, setErr] = useState<string | null>(null);
  const cb = useRef(onCredential);
  cb.current = onCredential;

  useEffect(() => {
    if (!clientId) return;
    let cancelled = false;
    void loadScript('https://accounts.google.com/gsi/client', 'google-gsi')
      .then(() => {
        if (cancelled || !host.current || !window.google) return;
        window.google.accounts.id.initialize({ client_id: clientId, callback: (r: { credential: string }) => cb.current(r.credential), ux_mode: 'popup' });
        window.google.accounts.id.renderButton(host.current, {
          type: 'standard', theme: 'outline', size: 'large', text: 'continue_with', shape: 'pill', logo_alignment: 'left', width: Math.min(320, host.current.clientWidth || 320),
        });
      })
      .catch((e) => setErr(errMessage(e)));
    return () => {
      cancelled = true;
    };
  }, [clientId]);

  if (!clientId) {
    return (
      <div>
        <button type="button" className="btn btn-google" disabled>
          <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path fill="currentColor" d="M17.6 9.2c0-.6-.1-1.200-.2-1.700H9v3.300h4.800a4.100 4.100 0 0 1-1.800 2.700v2.200h2.900c1.700-1.600 2.700-3.900 2.700-6.500ZM9 18c2.400 0 4.500-.8 5.900-2.200L12 13.600c-.8.500-1.800.9-3 .9-2.300 0-4.300-1.600-5-3.700H1v2.300A9 9 0 0 0 9 18ZM4 10.800a5.400 5.400 0 0 1 0-3.600V4.900H1a9 9 0 0 0 0 8.100l3-2.200ZM9 3.600c1.300 0 2.500.5 3.400 1.300l2.600-2.600A9 9 0 0 0 1 4.900l3 2.300c.7-2.100 2.700-3.600 5-3.600Z" /></svg>
          Continue with Google
        </button>
        <p className="muted small">Google sign-in isn't set up on this server yet. Use the email code below.</p>
      </div>
    );
  }
  return (
    <div>
      <div ref={host} className="google-host" aria-label="Continue with Google" />
      {err && <p className="field-error" role="alert">{err}</p>}
    </div>
  );
}
