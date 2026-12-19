import { useMemo } from 'react';
import QRCode from 'qrcode';

/** Draws a QR code as plain SVG rectangles (no HTML injection). Always dark on white so any phone camera can read it. */
export function QrCode({ value, size = 208, label }: { value: string; size?: number; label: string }) {
  const { n, path } = useMemo(() => {
    const qr = QRCode.create(value, { errorCorrectionLevel: 'M' });
    const n = qr.modules.size;
    const data = qr.modules.data;
    let d = '';
    for (let y = 0; y < n; y++) {
      let x = 0;
      while (x < n) {
        if (!data[y * n + x]) { x++; continue; }
        let run = 1;
        while (x + run < n && data[y * n + x + run]) run++;
        d += `M${x} ${y}h${run}v1h-${run}z`;
        x += run;
      }
    }
    return { n, path: d };
  }, [value]);
  const quiet = 3;
  return (
    <svg className="qr" width={size} height={size} viewBox={`${-quiet} ${-quiet} ${n + quiet * 2} ${n + quiet * 2}`} role="img" aria-label={label} shapeRendering="crispEdges">
      <rect x={-quiet} y={-quiet} width={n + quiet * 2} height={n + quiet * 2} fill="#ffffff" />
      <path d={path} fill="#101322" />
    </svg>
  );
}
