import { useRef, useState } from 'react';

/**
 * Six-box one-time-code entry. One real <input> sits invisibly over the boxes, so typing, paste, SMS/email autofill
 * (autocomplete="one-time-code"), screen readers and Playwright's fill() all behave like a normal text field.
 */
export function OtpField({ value, onChange, label, length = 6, error, autoFocus, inputRef, onComplete }: {
  value: string;
  onChange: (v: string) => void;
  label: string;
  length?: number;
  error?: boolean;
  autoFocus?: boolean;
  inputRef?: React.Ref<HTMLInputElement>;
  onComplete?: (v: string) => void;
}) {
  const [focus, setFocus] = useState(false);
  const own = useRef<HTMLInputElement | null>(null);
  const set = (raw: string) => {
    const v = raw.replace(/\D/g, '').slice(0, length);
    onChange(v);
    if (v.length === length) onComplete?.(v);
  };
  const active = Math.min(value.length, length - 1);
  return (
    <div className={`otp ${error ? 'bad' : ''} ${focus ? 'focus' : ''}`} onClick={() => own.current?.focus()}>
      <div className="otp-boxes" aria-hidden="true">
        {Array.from({ length }, (_, i) => (
          <span key={i} className={`otp-box ${value[i] ? 'filled' : ''} ${focus && i === active ? 'cur' : ''}`}>
            {value[i] ?? (focus && i === active ? <i className="otp-caret" /> : '')}
          </span>
        ))}
      </div>
      <input
        ref={(el) => {
          own.current = el;
          if (typeof inputRef === 'function') inputRef(el);
          else if (inputRef) (inputRef as { current: HTMLInputElement | null }).current = el;
        }}
        className="otp-real"
        aria-label={label}
        aria-invalid={error ? true : undefined}
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]*"
        maxLength={length}
        value={value}
        autoFocus={autoFocus}
        onChange={(e) => set(e.target.value)}
        onPaste={(e) => { e.preventDefault(); set(e.clipboardData.getData('text')); }}
        onFocus={() => setFocus(true)}
        onBlur={() => setFocus(false)}
      />
    </div>
  );
}

/** a***@gmail.com — shown instead of the full address on the code screens. */
export function maskEmail(e: string): string {
  const [u, d] = e.split('@');
  if (!d) return e;
  return `${u.slice(0, 1)}${'•'.repeat(Math.max(2, Math.min(u.length - 1, 5)))}@${d}`;
}
