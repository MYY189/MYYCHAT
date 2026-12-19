import { useEffect, useRef } from 'react';

export function MediaView({ stream, muted, mirror, contain, className }: { stream: MediaStream | null; muted?: boolean; mirror?: boolean; contain?: boolean; className?: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (el.srcObject !== stream) el.srcObject = stream;
    if (stream) void el.play().catch(() => {});
  }, [stream]);
  return <video ref={ref} className={`${className ?? ''} ${mirror ? 'mirror' : ''} ${contain ? 'contain' : ''}`} autoPlay playsInline muted={muted} />;
}
