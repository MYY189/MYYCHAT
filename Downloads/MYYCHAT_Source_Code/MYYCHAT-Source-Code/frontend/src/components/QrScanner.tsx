import { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';

/** Opens the camera and reports the first QR code it can read. The video never leaves the device. */
export function QrScanner({ onResult, onClose }: { onResult: (text: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [err, setErr] = useState<string | null>(null);
  const cb = useRef(onResult);
  cb.current = onResult;

  useEffect(() => {
    let stop = false;
    let stream: MediaStream | null = null;
    let raf = 0;
    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setErr('Scanning needs a camera and a secure (https) connection.');
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      } catch {
        setErr('Camera access was denied. Allow it in your browser settings, or compare the numbers instead.');
        return;
      }
      if (stop) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      const v = video.current!;
      v.srcObject = stream;
      await v.play().catch(() => {});
      const c = canvas.current!;
      const ctx = c.getContext('2d', { willReadFrequently: true })!;
      const tick = () => {
        if (stop) return;
        if (v.readyState >= 2 && v.videoWidth) {
          const w = Math.min(640, v.videoWidth);
          const h = Math.round((v.videoHeight / v.videoWidth) * w);
          c.width = w;
          c.height = h;
          ctx.drawImage(v, 0, 0, w, h);
          const hit = jsQR(ctx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'dontInvert' });
          if (hit?.data) {
            stop = true;
            cb.current(hit.data);
            return;
          }
        }
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    })();
    return () => {
      stop = true;
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  return (
    <div className="scanner">
      {err ? (
        <p className="field-error" role="alert">{err}</p>
      ) : (
        <div className="scanner-view">
          <video ref={video} playsInline muted aria-label="Camera preview" />
          <span className="scanner-frame" aria-hidden="true" />
        </div>
      )}
      <canvas ref={canvas} hidden />
      <p className="muted small">Point the camera at the code on {err ? 'their' : 'the other'} phone.</p>
      <button className="btn" onClick={onClose}>Cancel</button>
    </div>
  );
}
