import { useEffect, useRef, useState } from 'react';
import { Icon } from '../Icon';

export const MAX_VOICE_MS = 5 * 60 * 1000;
export const MIN_VOICE_MS = 1000;
const WAVE_BINS = 40;
const METER_BARS = 28;
const mmss = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;

export interface VoiceClip {
  blob: Blob;
  mime: string;
  duration: number; // seconds
  waveform: number[]; // WAVE_BINS ints, 0-100
}

/** Squeeze ~10 samples per second into a fixed number of bars, scaled so the loudest bar is full height. */
export function toWaveform(peaks: number[]): number[] {
  if (!peaks.length) return Array<number>(WAVE_BINS).fill(10);
  const bins: number[] = [];
  for (let i = 0; i < WAVE_BINS; i++) {
    const from = Math.floor((i * peaks.length) / WAVE_BINS);
    const to = Math.max(from + 1, Math.floor(((i + 1) * peaks.length) / WAVE_BINS));
    bins.push(Math.max(...peaks.slice(from, to)));
  }
  const top = Math.max(...bins, 0.001);
  return bins.map((v) => Math.max(8, Math.round((v / top) * 100)));
}

interface Props {
  onSend: (clip: VoiceClip) => void;
  onCancel: (reason?: string) => void;
}

/**
 * Records a voice note: live level meter, pause/resume, discard, send.
 * The audio never leaves the browser until the parent encrypts and uploads it.
 */
export function VoiceRecorder({ onSend, onCancel }: Props) {
  const [elapsed, setElapsed] = useState(0);
  const [paused, setPaused] = useState(false);
  const [levels, setLevels] = useState<number[]>(() => Array<number>(METER_BARS).fill(0));
  const [ready, setReady] = useState(false);
  const api = useRef<{ stop: (send: boolean) => void; pause: () => void; resume: () => void } | null>(null);
  const cb = useRef({ onSend, onCancel });
  cb.current = { onSend, onCancel };

  useEffect(() => {
    let dead = false;
    let stream: MediaStream | null = null;
    let ctx: AudioContext | null = null;
    let timer = 0;

    const cleanup = () => {
      window.clearInterval(timer);
      stream?.getTracks().forEach((t) => t.stop());
      void ctx?.close().catch(() => {});
    };

    (async () => {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
        cb.current.onCancel('Voice messages are not supported in this browser.');
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      } catch {
        if (!dead) cb.current.onCancel('Microphone access was denied. Allow it in your browser settings to send voice messages.');
        return;
      }
      if (dead) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      const mr = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      const peaks: number[] = [];
      let accum = 0; // recorded ms before the current segment
      let segStart = Date.now();
      let discard = false;
      const total = () => accum + (mr.state === 'recording' ? Date.now() - segStart : 0);

      let analyser: AnalyserNode | null = null;
      const buf = new Uint8Array(1024);
      try {
        ctx = new AudioContext();
        void ctx.resume();
        analyser = ctx.createAnalyser();
        analyser.fftSize = 1024;
        ctx.createMediaStreamSource(stream).connect(analyser);
      } catch {
        analyser = null; // recording still works without the meter
      }

      mr.ondataavailable = (e) => {
        if (e.data.size) chunks.push(e.data);
      };
      let sendOnStop = false;
      mr.onstop = () => {
        const ms = total();
        cleanup();
        if (discard || dead || !sendOnStop || !chunks.length) return;
        const mime = mr.mimeType || 'audio/webm';
        cb.current.onSend({ blob: new Blob(chunks, { type: mime }), mime, duration: Math.max(1, Math.round(ms / 1000)), waveform: toWaveform(peaks) });
      };

      api.current = {
        stop: (send) => {
          if (mr.state === 'inactive') return;
          if (mr.state === 'recording') accum += Date.now() - segStart;
          sendOnStop = send;
          discard = !send;
          mr.stop();
          if (!send) cb.current.onCancel();
        },
        pause: () => {
          if (mr.state !== 'recording') return;
          accum += Date.now() - segStart;
          mr.pause();
          setPaused(true);
        },
        resume: () => {
          if (mr.state !== 'paused') return;
          segStart = Date.now();
          mr.resume();
          setPaused(false);
        },
      };

      mr.start(250);
      segStart = Date.now();
      setReady(true);
      timer = window.setInterval(() => {
        const ms = total();
        setElapsed(ms);
        if (mr.state === 'recording' && analyser) {
          analyser.getByteTimeDomainData(buf);
          let sum = 0;
          for (let i = 0; i < buf.length; i++) {
            const v = (buf[i]! - 128) / 128;
            sum += v * v;
          }
          // Perceptual scale: quiet rooms still show a little life, normal speech fills most of the bar.
          const level = Math.min(1, Math.sqrt(Math.sqrt(sum / buf.length)) * 2.2);
          peaks.push(level);
          setLevels((l) => [...l.slice(1), level]);
        }
        if (ms >= MAX_VOICE_MS) api.current?.stop(true);
      }, 100);
    })();

    return () => {
      dead = true;
      cleanup();
      const a = api.current;
      api.current = null;
      if (a) {
        try {
          a.stop(false);
        } catch {
          /* already stopped */
        }
      }
    };
  }, []);

  const canSend = ready && elapsed >= MIN_VOICE_MS;
  return (
    <div className="composer recording voice-rec" role="group" aria-label="Recording voice message">
      <button className="icon-btn" aria-label="Discard recording" title="Discard" onClick={() => api.current?.stop(false)}><Icon name="trash" /></button>
      <span className={`rec-dot ${paused ? 'paused' : ''}`} aria-hidden="true" />
      <span className="rec-time" aria-live="off">{mmss(elapsed)}</span>
      <div className="rec-meter" aria-hidden="true">
        {levels.map((v, i) => (
          <i key={i} style={{ height: `${Math.max(12, Math.round(v * 100))}%` }} />
        ))}
      </div>
      <span className="muted small rec-state">{!ready ? 'Allow the microphone…' : paused ? 'Paused' : elapsed < MIN_VOICE_MS ? 'Recording…' : 'Recording'}</span>
      <button className="icon-btn" aria-label={paused ? 'Resume recording' : 'Pause recording'} title={paused ? 'Resume' : 'Pause'} disabled={!ready} onClick={() => (paused ? api.current?.resume() : api.current?.pause())}>
        <Icon name={paused ? 'mic' : 'pause'} />
      </button>
      <button className="btn btn-primary" disabled={!canSend} title={canSend ? 'Send voice message' : 'Record at least one second'} onClick={() => api.current?.stop(true)}>
        <Icon name="send" size={18} /> Send
      </button>
    </div>
  );
}
