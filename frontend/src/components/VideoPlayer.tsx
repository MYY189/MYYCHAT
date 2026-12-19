import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from './Icon';

export interface VideoSource { label: string; src: string }
interface Props {
  src: string;
  /** Optional alternative renditions, for example 1080p / 720p. The player keeps your place when you switch. */
  sources?: VideoSource[];
  poster?: string;
  title?: string;
  autoPlay?: boolean;
  className?: string;
  /** Called when the user presses Esc inside the player and it is not fullscreen. */
  onEscape?: () => void;
}

const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
const fmt = (s: number) => {
  if (!isFinite(s) || s < 0) s = 0;
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = Math.floor(s % 60);
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`;
};
const SHORTCUTS: [string, string][] = [
  ['Space / K', 'Play or pause'], ['J / L', 'Back / forward 10 s'], ['← / →', 'Back / forward 5 s'], ['↑ / ↓', 'Volume'],
  ['M', 'Mute'], ['F', 'Fullscreen'], ['< / >', 'Slower / faster'], [', / .', 'Step a frame (paused)'], ['0 – 9', 'Jump to 0 – 90 %'], ['?', 'This help'],
];

export function VideoPlayer({ src, sources, poster, title, autoPlay, className, onEscape }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const vid = useRef<HTMLVideoElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const ambient = useRef<HTMLCanvasElement>(null);
  const thumbCanvas = useRef<HTMLCanvasElement>(null);
  const pv = useRef<HTMLVideoElement | null>(null);
  const hideTimer = useRef<number | null>(null);
  const osdTimer = useRef<number | null>(null);
  const resume = useRef<{ t: number; play: boolean } | null>(null);
  const thumbReq = useRef(-1);

  const list = useMemo<VideoSource[]>(() => (sources && sources.length ? sources : [{ label: 'Original', src }]), [sources, src]);
  const [qIdx, setQIdx] = useState(0);
  const current = list[Math.min(qIdx, list.length - 1)];

  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [dur, setDur] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [vol, setVol] = useState(1);
  const [muted, setMuted] = useState(false);
  const [rate, setRate] = useState(1);
  const [waiting, setWaiting] = useState(false);
  const [err, setErr] = useState(false);
  const [ui, setUi] = useState(true);
  const [menu, setMenu] = useState<null | 'speed' | 'quality'>(null);
  const [full, setFull] = useState(false);
  const [help, setHelp] = useState(false);
  const [hover, setHover] = useState<{ x: number; t: number } | null>(null);
  const [scrub, setScrub] = useState(false);
  const [osd, setOsd] = useState<{ key: number; text: string; icon?: string } | null>(null);
  const [ripple, setRipple] = useState<{ key: number; side: 'l' | 'r' } | null>(null);

  const flash = useCallback((text: string, icon?: string) => {
    setOsd({ key: Date.now(), text, icon });
    if (osdTimer.current) window.clearTimeout(osdTimer.current);
    osdTimer.current = window.setTimeout(() => setOsd(null), 900);
  }, []);

  const poke = useCallback(() => {
    setUi(true);
    if (hideTimer.current) window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => {
      if (vid.current && !vid.current.paused && !scrub) {
        setUi(false);
        setMenu(null);
      }
    }, 2600);
  }, [scrub]);
  useEffect(() => () => {
    if (hideTimer.current) window.clearTimeout(hideTimer.current);
    if (osdTimer.current) window.clearTimeout(osdTimer.current);
  }, []);

  const toggle = useCallback(() => {
    const v = vid.current;
    if (!v) return;
    if (v.paused) void v.play().catch(() => {});
    else v.pause();
  }, []);
  const seekBy = useCallback((d: number) => {
    const v = vid.current;
    if (!v || !isFinite(v.duration)) return;
    v.currentTime = Math.max(0, Math.min(v.duration, v.currentTime + d));
    flash(`${d > 0 ? '+' : ''}${d} s`, d > 0 ? 'fwd10' : 'back10');
  }, [flash]);
  const setVolume = useCallback((n: number) => {
    const v = vid.current;
    if (!v) return;
    const x = Math.max(0, Math.min(1, n));
    v.volume = x;
    v.muted = x === 0;
    flash(`Volume ${Math.round(x * 100)}%`, x === 0 ? 'volumeOff' : 'volume');
  }, [flash]);
  const toggleMute = useCallback(() => {
    const v = vid.current;
    if (!v) return;
    v.muted = !v.muted;
    flash(v.muted ? 'Muted' : 'Sound on', v.muted ? 'volumeOff' : 'volume');
  }, [flash]);
  const setSpeed = useCallback((r: number) => {
    if (vid.current) vid.current.playbackRate = r;
    setRate(r);
    flash(`${r}× speed`, 'gauge');
  }, [flash]);
  const toggleFull = useCallback(() => {
    const el = wrap.current;
    if (!el) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void el.requestFullscreen?.().catch(() => {});
  }, []);
  useEffect(() => {
    const on = () => setFull(document.fullscreenElement === wrap.current);
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, []);

  // switching quality keeps the playhead
  const pickQuality = (i: number) => {
    const v = vid.current;
    if (v) resume.current = { t: v.currentTime, play: !v.paused };
    setQIdx(i);
    setMenu(null);
    flash(list[i].label, 'sliders');
  };

  // video element events
  useEffect(() => {
    const v = vid.current;
    if (!v) return;
    const onTime = () => {
      setTime(v.currentTime);
      if (v.buffered.length) setBuffered(v.buffered.end(v.buffered.length - 1));
    };
    const on: [string, () => void][] = [
      ['timeupdate', onTime], ['progress', onTime],
      ['loadedmetadata', () => { setDur(v.duration); setErr(false); if (resume.current) { v.currentTime = resume.current.t; if (resume.current.play) void v.play().catch(() => {}); resume.current = null; } }],
      ['durationchange', () => setDur(v.duration)],
      ['play', () => { setPlaying(true); poke(); }], ['pause', () => { setPlaying(false); setUi(true); }],
      ['waiting', () => setWaiting(true)], ['playing', () => setWaiting(false)], ['canplay', () => setWaiting(false)],
      ['volumechange', () => { setVol(v.volume); setMuted(v.muted); }],
      ['ratechange', () => setRate(v.playbackRate)],
      ['error', () => setErr(true)],
    ];
    on.forEach(([e, f]) => v.addEventListener(e, f));
    return () => on.forEach(([e, f]) => v.removeEventListener(e, f));
  }, [poke, current.src]);

  // ambient glow: a tiny canvas of the current frame, blurred by CSS
  useEffect(() => {
    const c = ambient.current, v = vid.current;
    if (!c || !v) return;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    const t = window.setInterval(() => {
      if (v.readyState >= 2 && !document.hidden) {
        try { ctx.drawImage(v, 0, 0, c.width, c.height); } catch { /* cross-origin */ }
      }
    }, 400);
    return () => window.clearInterval(t);
  }, [current.src]);

  // hidden preview video for timeline thumbnails
  useEffect(() => {
    const p = document.createElement('video');
    p.muted = true;
    p.preload = 'auto';
    p.src = current.src;
    pv.current = p;
    const done = () => {
      const c = thumbCanvas.current;
      const ctx = c?.getContext('2d');
      if (c && ctx && p.videoWidth) {
        c.height = Math.round((c.width * p.videoHeight) / p.videoWidth);
        try { ctx.drawImage(p, 0, 0, c.width, c.height); } catch { /* ignore */ }
      }
    };
    p.addEventListener('seeked', done);
    return () => {
      p.removeEventListener('seeked', done);
      p.removeAttribute('src');
      p.load();
      pv.current = null;
    };
  }, [current.src]);

  const fracAt = (clientX: number) => {
    const r = bar.current!.getBoundingClientRect();
    return Math.max(0, Math.min(1, (clientX - r.left) / r.width));
  };
  const onBarMove = (e: React.PointerEvent) => {
    if (!dur) return;
    const f = fracAt(e.clientX);
    const r = bar.current!.getBoundingClientRect();
    setHover({ x: Math.max(80, Math.min(r.width - 80, f * r.width)), t: f * dur });
    const slot = Math.round((f * dur) / 1.5);
    if (slot !== thumbReq.current && pv.current && pv.current.readyState >= 1) {
      thumbReq.current = slot;
      pv.current.currentTime = f * dur;
    }
    if (scrub && vid.current) vid.current.currentTime = f * dur;
  };
  const onBarDown = (e: React.PointerEvent) => {
    if (!dur) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setScrub(true);
    if (vid.current) vid.current.currentTime = fracAt(e.clientX) * dur;
  };

  // keyboard (only while the player is focused or fullscreen, so typing elsewhere is never hijacked)
  const onKey = (e: React.KeyboardEvent) => {
    const v = vid.current;
    if (!v || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key;
    let used = true;
    if (k === ' ' || k === 'k' || k === 'K') toggle();
    else if (k === 'ArrowLeft') seekBy(-5);
    else if (k === 'ArrowRight') seekBy(5);
    else if (k === 'j' || k === 'J') seekBy(-10);
    else if (k === 'l' || k === 'L') seekBy(10);
    else if (k === 'ArrowUp') setVolume(v.volume + 0.1);
    else if (k === 'ArrowDown') setVolume(v.volume - 0.1);
    else if (k === 'm' || k === 'M') toggleMute();
    else if (k === 'f' || k === 'F') toggleFull();
    else if (k === '>' ) setSpeed(SPEEDS[Math.min(SPEEDS.length - 1, SPEEDS.findIndex((x) => x >= rate + 0.001) < 0 ? SPEEDS.length - 1 : SPEEDS.findIndex((x) => x > rate + 0.001))]);
    else if (k === '<') setSpeed([...SPEEDS].reverse().find((x) => x < rate - 0.001) ?? SPEEDS[0]);
    else if (k === '.' && v.paused) { v.currentTime += 1 / 30; flash('Next frame'); }
    else if (k === ',' && v.paused) { v.currentTime -= 1 / 30; flash('Previous frame'); }
    else if (/^[0-9]$/.test(k) && dur) { v.currentTime = (dur * Number(k)) / 10; flash(`${Number(k) * 10}%`); }
    else if (k === '?') setHelp((h) => !h);
    else if (k === 'Escape') {
      if (help) setHelp(false);
      else if (menu) setMenu(null);
      else if (!document.fullscreenElement && onEscape) onEscape();
      else used = false;
    } else used = false;
    if (used) {
      e.preventDefault();
      e.stopPropagation();
      poke();
    }
  };

  const tap = useRef<{ t: number; side: 'l' | 'r' | 'c' } | null>(null);
  const onStageClick = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('.vp-ctl, .vp-menu, .vp-help')) return;
    const r = wrap.current!.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    const side = x < 0.33 ? 'l' : x > 0.67 ? 'r' : 'c';
    const now = Date.now();
    if (tap.current && now - tap.current.t < 300 && tap.current.side === side) {
      tap.current = null;
      if (side === 'c') toggleFull();
      else {
        seekBy(side === 'l' ? -10 : 10);
        setRipple({ key: now, side });
        window.setTimeout(() => setRipple(null), 600);
      }
      return;
    }
    tap.current = { t: now, side };
    window.setTimeout(() => {
      if (tap.current && Date.now() - tap.current.t >= 290) {
        tap.current = null;
        toggle();
      }
    }, 300);
    setMenu(null);
    poke();
  };

  const pct = dur ? (time / dur) * 100 : 0;
  const bufPct = dur ? (buffered / dur) * 100 : 0;
  const volIcon = muted || vol === 0 ? 'volumeOff' : 'volume';

  return (
    <div
      ref={wrap}
      className={`vp${ui || !playing ? ' ui' : ''}${full ? ' is-full' : ''}${className ? ' ' + className : ''}`}
      tabIndex={0}
      role="group"
      aria-label={title ? `Video player: ${title}` : 'Video player'}
      onKeyDown={onKey}
      onMouseMove={poke}
      onPointerDown={() => wrap.current?.focus({ preventScroll: true })}
      onClick={onStageClick}
    >
      <canvas ref={ambient} className="vp-ambient" width={32} height={18} aria-hidden="true" />
      <video
        key={current.src}
        ref={vid}
        className="vp-video"
        src={current.src}
        poster={poster}
        autoPlay={autoPlay}
        playsInline
        preload="metadata"
      />
      <div className="vp-vignette" aria-hidden="true" />
      {title && <div className="vp-title"><span>{title}</span></div>}

      {waiting && !err && <div className="vp-spin" role="status" aria-label="Buffering" />}
      {err && <div className="vp-err" role="alert"><Icon name="ban" size={28} /><p>This video can't be played in your browser.</p></div>}
      {!playing && !err && !waiting && dur > 0 && time === 0 && (
        <button type="button" className="vp-big" aria-label="Play" onClick={(e) => { e.stopPropagation(); toggle(); }}><Icon name="play" size={34} filled /></button>
      )}
      {ripple && <div key={ripple.key} className={`vp-ripple ${ripple.side}`} aria-hidden="true"><Icon name={ripple.side === 'l' ? 'back10' : 'fwd10'} size={40} /></div>}
      {osd && (
        <div key={osd.key} className="vp-osd" aria-live="polite">
          {osd.icon && <Icon name={osd.icon as never} size={22} />}<span>{osd.text}</span>
        </div>
      )}

      <div className="vp-ctl" onClick={(e) => e.stopPropagation()}>
        <div
          ref={bar}
          className={`vp-bar${scrub ? ' scrub' : ''}`}
          role="slider"
          tabIndex={-1}
          aria-label="Seek"
          aria-valuemin={0}
          aria-valuemax={Math.round(dur)}
          aria-valuenow={Math.round(time)}
          aria-valuetext={`${fmt(time)} of ${fmt(dur)}`}
          onPointerMove={onBarMove}
          onPointerLeave={() => !scrub && setHover(null)}
          onPointerDown={onBarDown}
          onPointerUp={() => { setScrub(false); setHover(null); }}
          onPointerCancel={() => { setScrub(false); setHover(null); }}
        >
          <div className="vp-track">
            <i className="vp-buf" style={{ width: `${bufPct}%` }} />
            <i className="vp-fill" style={{ width: `${pct}%` }} />
            <b className="vp-knob" style={{ left: `${pct}%` }} />
          </div>
          {hover && (
            <div className="vp-tip" style={{ left: hover.x }}>
              <canvas ref={thumbCanvas} width={160} height={90} />
              <span>{fmt(hover.t)}</span>
            </div>
          )}
        </div>
        <div className="vp-row">
          <button type="button" className="vp-b" aria-label={playing ? 'Pause' : 'Play'} onClick={toggle}><Icon name={playing ? 'pause' : 'play'} size={22} filled /></button>
          <button type="button" className="vp-b" aria-label="Back 10 seconds" onClick={() => seekBy(-10)}><Icon name="back10" /></button>
          <button type="button" className="vp-b" aria-label="Forward 10 seconds" onClick={() => seekBy(10)}><Icon name="fwd10" /></button>
          <div className="vp-vol">
            <button type="button" className="vp-b" aria-label={muted ? 'Unmute' : 'Mute'} onClick={toggleMute}><Icon name={volIcon} /></button>
            <input type="range" min={0} max={1} step={0.02} value={muted ? 0 : vol} aria-label="Volume" onChange={(e) => setVolume(Number(e.target.value))} style={{ ['--v' as string]: `${(muted ? 0 : vol) * 100}%` }} />
          </div>
          <span className="vp-time">{fmt(time)} <em>/</em> {fmt(dur)}</span>
          <span className="vp-spacer" />
          <div className="vp-menu-anchor">
            <button type="button" className={`vp-b vp-chip${menu === 'speed' ? ' on' : ''}`} aria-haspopup="menu" aria-expanded={menu === 'speed'} aria-label="Playback speed" onClick={() => setMenu(menu === 'speed' ? null : 'speed')}>{rate}×</button>
            {menu === 'speed' && (
              <div className="vp-menu" role="menu" aria-label="Playback speed">
                {SPEEDS.map((s) => <button key={s} role="menuitemradio" aria-checked={s === rate} className={s === rate ? 'on' : ''} onClick={() => { setSpeed(s); setMenu(null); }}>{s === 1 ? 'Normal' : `${s}×`}</button>)}
              </div>
            )}
          </div>
          <div className="vp-menu-anchor">
            <button type="button" className={`vp-b vp-chip${menu === 'quality' ? ' on' : ''}`} aria-haspopup="menu" aria-expanded={menu === 'quality'} aria-label="Quality" onClick={() => setMenu(menu === 'quality' ? null : 'quality')}><Icon name="settings" size={18} /> {current.label}</button>
            {menu === 'quality' && (
              <div className="vp-menu" role="menu" aria-label="Quality">
                {list.map((q, i) => <button key={q.label} role="menuitemradio" aria-checked={i === qIdx} className={i === qIdx ? 'on' : ''} onClick={() => pickQuality(i)}>{q.label}</button>)}
                {list.length === 1 && <small>Only the original file is available for this video.</small>}
              </div>
            )}
          </div>
          <button type="button" className="vp-b" aria-label="Keyboard shortcuts" onClick={() => setHelp((h) => !h)}><Icon name="info" size={18} /></button>
          <button type="button" className="vp-b" aria-label={full ? 'Exit fullscreen' : 'Fullscreen'} onClick={toggleFull}><Icon name={full ? 'exitFs' : 'fullscreen'} /></button>
        </div>
      </div>

      {help && (
        <div className="vp-help" role="dialog" aria-label="Keyboard shortcuts" onClick={(e) => e.stopPropagation()}>
          <h3>Keyboard shortcuts</h3>
          <dl>{SHORTCUTS.map(([k, d]) => <div key={k}><dt>{k}</dt><dd>{d}</dd></div>)}</dl>
          <button type="button" className="btn btn-sm" onClick={() => setHelp(false)}>Close</button>
        </div>
      )}
    </div>
  );
}
