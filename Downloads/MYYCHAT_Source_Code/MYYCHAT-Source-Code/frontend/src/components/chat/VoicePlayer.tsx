import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { Icon } from '../Icon';

const SPEEDS = [1, 1.5, 2];
const mmss = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
let nowPlaying: HTMLAudioElement | null = null; // only one voice message plays at a time

interface Props {
  url: string;
  duration?: number; // seconds, stored in the message (recordings from MediaRecorder carry no length)
  waveform?: number[];
}

export function VoicePlayer({ url, duration, waveform }: Props) {
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [pos, setPos] = useState(0);
  const [len, setLen] = useState(duration && duration > 0 ? duration : 0);
  const [rate, setRate] = useState(1);
  const bars = waveform && waveform.length ? waveform : Array<number>(40).fill(30);

  useEffect(() => {
    const a = audio.current;
    if (!a) return;
    const onMeta = () => {
      if (Number.isFinite(a.duration) && a.duration > 0) {
        setLen(a.duration);
      } else if (a.duration === Infinity) {
        // Chrome writes webm without a length: seeking far ahead makes it compute one.
        a.currentTime = 1e7;
        const fix = () => {
          a.removeEventListener('timeupdate', fix);
          if (Number.isFinite(a.duration) && a.duration > 0) setLen(a.duration);
          a.currentTime = 0;
        };
        a.addEventListener('timeupdate', fix);
      }
    };
    const onTime = () => setPos(a.currentTime);
    const onEnd = () => {
      setPlaying(false);
      setPos(0);
      a.currentTime = 0;
    };
    const onPause = () => setPlaying(false);
    const onPlay = () => setPlaying(true);
    a.addEventListener('loadedmetadata', onMeta);
    a.addEventListener('timeupdate', onTime);
    a.addEventListener('ended', onEnd);
    a.addEventListener('pause', onPause);
    a.addEventListener('play', onPlay);
    return () => {
      a.removeEventListener('loadedmetadata', onMeta);
      a.removeEventListener('timeupdate', onTime);
      a.removeEventListener('ended', onEnd);
      a.removeEventListener('pause', onPause);
      a.removeEventListener('play', onPlay);
      if (nowPlaying === a) nowPlaying = null;
    };
  }, [url]);

  const toggle = () => {
    const a = audio.current;
    if (!a) return;
    if (a.paused) {
      if (nowPlaying && nowPlaying !== a) nowPlaying.pause();
      nowPlaying = a;
      a.playbackRate = rate;
      void a.play().catch(() => setPlaying(false));
    } else {
      a.pause();
    }
  };

  const seekTo = (frac: number) => {
    const a = audio.current;
    if (!a || !len) return;
    const t = Math.min(len, Math.max(0, frac * len));
    a.currentTime = t;
    setPos(t);
  };
  const fromPointer = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    seekTo((e.clientX - r.left) / r.width);
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const a = audio.current;
    if (!a) return;
    if (e.key === 'ArrowRight') seekTo((a.currentTime + 5) / len);
    else if (e.key === 'ArrowLeft') seekTo((a.currentTime - 5) / len);
    else if (e.key === ' ' || e.key === 'Enter') toggle();
    else return;
    e.preventDefault();
  };
  const cycleRate = () => {
    const next = SPEEDS[(SPEEDS.indexOf(rate) + 1) % SPEEDS.length]!;
    setRate(next);
    if (audio.current) audio.current.playbackRate = next;
  };

  const frac = len ? Math.min(1, pos / len) : 0;
  return (
    <div className={`voice voice-card${playing ? ' is-playing' : ''}`} role="group" aria-label="Voice message">
      <audio ref={audio} src={url} preload="metadata" />
      <button type="button" className="voice-play" aria-label={playing ? 'Pause voice message' : 'Play voice message'} onClick={toggle}>
        <Icon name={playing ? 'pause' : 'play'} size={22} filled={!playing} />
      </button>
      <div className="voice-body">
        <div
          className="voice-wave"
          role="slider"
          tabIndex={0}
          aria-label="Seek"
          aria-valuemin={0}
          aria-valuemax={Math.round(len)}
          aria-valuenow={Math.round(pos)}
          aria-valuetext={`${mmss(pos)} of ${mmss(len)}`}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            fromPointer(e);
          }}
          onPointerMove={(e) => e.buttons === 1 && fromPointer(e)}
          onKeyDown={onKey}
        >
          {bars.map((h, i) => (
            <i key={i} className={(i + 0.5) / bars.length <= frac ? 'on' : ''} style={{ height: `${Math.max(12, h)}%` }} />
          ))}
          <b className="voice-knob" style={{ left: `${frac * 100}%` }} aria-hidden="true" />
        </div>
        <div className="voice-meta">
          <span className="voice-kind"><Icon name="mic" size={13} /> Voice message</span>
          <span className="voice-time">{mmss(playing || pos > 0 ? pos : len)}{(playing || pos > 0) && len ? <em> / {mmss(len)}</em> : null}</span>
          <button type="button" className="voice-rate" aria-label={`Playback speed ${rate}x. Change speed`} onClick={cycleRate}>{rate}×</button>
        </div>
      </div>
    </div>
  );
}
