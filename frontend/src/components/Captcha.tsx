import { useCallback, useEffect, useRef, useState } from 'react';
import { authApi } from '../api/endpoints';
import { errMessage } from '../api/client';
import type { AuthConfig } from '../api/types';
import { loadScript } from '../lib/util';
import { Icon } from './Icon';

export type CaptchaValue = { captcha_id: string; captcha_answer: string } | { captcha_token: string } | null;

interface Props {
  config: AuthConfig['captcha'];
  onChange: (v: CaptchaValue) => void;
  /** Increment to force a fresh challenge (captchas are single use). */
  resetKey: number;
}

declare global {
  interface Window {
    turnstile?: { render: (el: HTMLElement, o: Record<string, unknown>) => string; reset: (id?: string) => void; remove: (id?: string) => void };
    grecaptcha?: { ready: (cb: () => void) => void; render: (el: HTMLElement, o: Record<string, unknown>) => number; reset: (id?: number) => void };
    google?: { accounts: { id: { initialize: (o: Record<string, unknown>) => void; renderButton: (el: HTMLElement, o: Record<string, unknown>) => void } } };
  }
}

function Builtin({ onChange, resetKey }: Omit<Props, 'config'>) {
  const [captcha, setCaptcha] = useState<{ id: string; svg: string } | null>(null);
  const [answer, setAnswer] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    setErr(null);
    setAnswer('');
    onChange(null);
    try {
      const c = await authApi.captcha();
      setCaptcha({ id: c.captcha_id, svg: c.svg });
    } catch (e) {
      setCaptcha(null);
      setErr(errMessage(e));
    } finally {
      setBusy(false);
    }
  }, [onChange]);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey]);

  return (
    <div className="captcha">
      <div className="captcha-row">
        <div className="captcha-img" aria-busy={busy}>
          {captcha ? <img alt="Captcha: type the characters you see" src={`data:image/svg+xml;utf8,${encodeURIComponent(captcha.svg)}`} /> : <span className="muted">{busy ? 'Loading…' : 'Unavailable'}</span>}
        </div>
        <button type="button" className="icon-btn" aria-label="Get a new captcha" onClick={() => void load()} disabled={busy}>
          <Icon name="refresh" />
        </button>
      </div>
      <label className="field">
        <span>Type the characters above</span>
        <input
          value={answer}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          maxLength={8}
          onChange={(e) => {
            const v = e.target.value;
            setAnswer(v);
            onChange(captcha && v.trim().length >= 4 ? { captcha_id: captcha.id, captcha_answer: v.trim() } : null);
          }}
        />
      </label>
      {err && <p className="field-error" role="alert">{err}</p>}
    </div>
  );
}

function Widget({ config, onChange, resetKey }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const idRef = useRef<string | number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const cb = useRef(onChange);
  cb.current = onChange;
  const provider = config.provider;

  useEffect(() => {
    let cancelled = false;
    const el = host.current;
    if (!el || !config.site_key) return;
    const done = (t: string) => cb.current({ captcha_token: t });
    const expired = () => cb.current(null);
    (async () => {
      try {
        if (provider === 'turnstile') {
          await loadScript('https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit', 'cf-turnstile');
          if (cancelled || !window.turnstile) return;
          idRef.current = window.turnstile.render(el, { sitekey: config.site_key, callback: done, 'expired-callback': expired, 'error-callback': expired });
        } else {
          await loadScript('https://www.google.com/recaptcha/api.js?render=explicit', 'g-recaptcha');
          await new Promise<void>((res) => window.grecaptcha?.ready(res));
          if (cancelled || !window.grecaptcha) return;
          idRef.current = window.grecaptcha.render(el, { sitekey: config.site_key, callback: done, 'expired-callback': expired, 'error-callback': expired });
        }
      } catch (e) {
        setErr(errMessage(e));
      }
    })();
    return () => {
      cancelled = true;
      if (provider === 'turnstile' && idRef.current != null) window.turnstile?.remove(String(idRef.current));
      el.innerHTML = '';
      idRef.current = null;
    };
  }, [provider, config.site_key]);

  useEffect(() => {
    onChange(null);
    if (idRef.current == null) return;
    if (provider === 'turnstile') window.turnstile?.reset(String(idRef.current));
    else window.grecaptcha?.reset(Number(idRef.current));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey]);

  return (
    <div className="captcha">
      {!config.site_key && <p className="field-error">Captcha is not configured on the server (missing site key).</p>}
      <div ref={host} />
      {err && <p className="field-error" role="alert">{err}</p>}
    </div>
  );
}

export function Captcha(props: Props) {
  return props.config.provider === 'builtin' ? <Builtin onChange={props.onChange} resetKey={props.resetKey} /> : <Widget {...props} />;
}
