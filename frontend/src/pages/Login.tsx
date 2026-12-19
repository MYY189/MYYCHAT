import { OtpField, maskEmail } from '../components/OtpField';
import { setNameStep } from '../lib/nameStep';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { authApi } from '../api/endpoints';
import { ApiError, errMessage } from '../api/client';
import type { AuthConfig } from '../api/types';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import { Captcha, type CaptchaValue } from '../components/Captcha';
import { GoogleButton } from '../components/GoogleButton';
import { Logo, Loading } from '../components/Feedback';
import { Icon } from '../components/Icon';
import { LinkWithQr } from '../components/LinkWithQr';

type Step = 'email' | 'captcha' | 'otp' | 'qr';

export function Login() {
  const { status, acceptLogin } = useAuth();
  const { theme, toggle } = useTheme();
  const nav = useNavigate();
  const loc = useLocation();
  const nextParam = new URLSearchParams(loc.search).get('next');
  const from = (loc.state as { from?: string } | null)?.from || (nextParam && nextParam.startsWith('/') && !nextParam.startsWith('//') ? nextParam : '/chats');

  const [cfg, setCfg] = useState<AuthConfig | null>(null);
  const [cfgErr, setCfgErr] = useState<string | null>(null);
  const [step, setStep] = useState<Step>('email');
  const [email, setEmail] = useState('');
  const [captcha, setCaptcha] = useState<CaptchaValue>(null);
  const [resetKey, setResetKey] = useState(0);
  const [otp, setOtp] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);
  const otpRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    authApi.config().then(setCfg).catch((e) => setCfgErr(errMessage(e)));
  }, []);
  useEffect(() => {
    if (cooldown <= 0) return;
    const t = window.setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => window.clearTimeout(t);
  }, [cooldown]);
  useEffect(() => {
    if (step === 'otp') otpRef.current?.focus();
  }, [step]);

  const onCaptcha = useCallback((v: CaptchaValue) => setCaptcha(v), []);

  if (status === 'authed') return <Navigate to={from} replace />;

  const finish = (r: Parameters<typeof acceptLogin>[0]) => {
    setNameStep();
    acceptLogin(r);
    nav(from, { replace: true });
  };

  const submitEmail = (e: FormEvent) => {
    e.preventDefault();
    setErr(null);
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setErr('Enter a valid email address.');
    setCaptcha(null);
    setResetKey((k) => k + 1);
    setStep('captcha');
  };

  const requestOtp = async () => {
    if (!captcha) return;
    setBusy(true);
    setErr(null);
    try {
      await authApi.requestOtp({ email: email.trim().toLowerCase(), ...captcha });
      setOtp('');
      setCooldown(60);
      setStep('otp');
    } catch (e) {
      if (e instanceof ApiError && e.status === 429) {
        const wait = e.retryAfter ?? 60;
        setCooldown(wait);
        setErr(`Too many requests. Try again in ${wait >= 60 ? `${Math.ceil(wait / 60)} min` : `${wait}s`}.`);
      } else setErr(errMessage(e));
      setCaptcha(null);
      setResetKey((k) => k + 1);
    } finally {
      setBusy(false);
    }
  };

  const verify = async (e: FormEvent) => {
    e.preventDefault();
    if (otp.length !== 6) return;
    setBusy(true);
    setErr(null);
    try {
      finish(await authApi.verifyOtp(email.trim().toLowerCase(), otp));
    } catch (x) {
      setErr(errMessage(x));
      setOtp('');
    } finally {
      setBusy(false);
    }
  };

  const google = async (credential: string) => {
    setBusy(true);
    setErr(null);
    try {
      finish(await authApi.google(credential));
    } catch (x) {
      setErr(errMessage(x));
    } finally {
      setBusy(false);
    }
  };

  const resend = () => {
    setErr(null);
    setCaptcha(null);
    setResetKey((k) => k + 1);
    setStep('captcha');
  };

  return (
    <main className="login">
      <section className="login-art" aria-hidden="true">
        <Logo size={56} />
        <h1>Talk freely.<br />Meet easily.</h1>
        <p>Private chats, calls and meetings with attendance you can trust. End-to-end encrypted by default.</p>
        <div className="orbit"><i /><i /><i /></div>
      </section>
      <section className="login-card">
        <button className="icon-btn theme-btn" aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`} onClick={toggle}>
          <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
        </button>
        <div className="brand-row"><Logo /> <strong>MYYCHAT</strong></div>
        {!cfg && !cfgErr ? (
          <Loading />
        ) : (
          <>
            {cfgErr && <p className="field-error" role="alert">{cfgErr}</p>}
            {step === 'email' && cfg && (
              <>
                <h2>Sign in or create an account</h2>
                <GoogleButton clientId={cfg.google_client_id} onCredential={(c) => void google(c)} />
                <div className="or"><span>or use email</span></div>
                <form onSubmit={submitEmail} className="stack" noValidate>
                  <label className="field">
                    <span>Email address</span>
                    <input type="email" inputMode="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" required />
                  </label>
                  {err && <p className="field-error" role="alert">{err}</p>}
                  <button className="btn btn-primary" disabled={busy || !email}>Continue</button>
                </form>
                <p className="muted small">No password needed. We email you a 6-digit code.</p>
                <button type="button" className="btn btn-ghost link-qr-btn" onClick={() => { setErr(null); setStep('qr'); }}>Link with QR code</button>
              </>
            )}
            {step === 'qr' && <LinkWithQr onDone={finish} onBack={() => setStep('email')} />}
            {step === 'captcha' && cfg && (
              <>
                <h2>Quick check</h2>
                <p className="muted">Confirm you are human so we can send a code to <strong>{email}</strong>.</p>
                <Captcha config={cfg.captcha} onChange={onCaptcha} resetKey={resetKey} />
                {err && <p className="field-error" role="alert">{err}</p>}
                <div className="row">
                  <button className="btn" onClick={() => { setErr(null); setStep('email'); }}>Back</button>
                  <button className="btn btn-primary grow" disabled={!captcha || busy || cooldown > 0} onClick={() => void requestOtp()}>
                    {busy ? 'Sending…' : cooldown > 0 ? `Wait ${cooldown}s` : 'Send code'}
                  </button>
                </div>
              </>
            )}
            {step === 'otp' && (
              <form onSubmit={(e) => void verify(e)} className="stack">
                <div className="otp-hero" aria-hidden="true"><Icon name="lock" size={26} /></div>
                <h2 className="otp-title">Enter your code</h2>
                <p className="muted otp-sub">We sent a 6-digit code to <strong>{maskEmail(email)}</strong>. It expires in 5 minutes.</p>
                <OtpField label="6-digit code" value={otp} onChange={(v) => { setOtp(v); if (err) setErr(null); }} error={!!err} inputRef={otpRef} autoFocus />
                {err && <p className="field-error" role="alert">{err}</p>}
                <button className="btn btn-primary" disabled={busy || otp.length !== 6}>{busy ? 'Verifying…' : 'Verify and continue'}</button>
                <div className="otp-meta">
                  <button type="button" className="btn btn-ghost" onClick={() => { setErr(null); setStep('email'); }}>Change email</button>
                  <button type="button" className="btn btn-ghost" disabled={cooldown > 0} onClick={resend}>
                    {cooldown > 0 ? `Resend in ${cooldown}s` : 'Resend code'}
                  </button>
                </div>
                <p className="otp-tip">Can't find it? Check your spam folder. Never share this code with anyone.</p>
              </form>
            )}
          </>
        )}
      </section>
    </main>
  );
}
