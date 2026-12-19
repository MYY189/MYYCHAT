import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../Icon';
import { fmtAgo, fmtLeft, mapsUrl } from '../../lib/liveLocation';

const LiveMap = lazy(() => import('./LiveMap'));

export interface ViewerLoc { lat: number; lng: number; accuracy?: number; label?: string; live?: { until: number; stopped?: boolean; updatedAt: number } }

/** Full-screen "Live location" viewer. `loc` re-renders with each update so the marker moves. */
export function LocationViewer({ loc, mine, onStop, onClose }: { loc: ViewerLoc; mine: boolean; onStop: () => void; onClose: () => void }) {
  const [, tick] = useState(0);
  const [failed, setFailed] = useState(typeof navigator !== 'undefined' && navigator.onLine === false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const t = window.setInterval(() => tick((x) => x + 1), 1000);
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>('button')?.focus();
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', key);
    return () => { window.clearInterval(t); document.removeEventListener('keydown', key); prev?.focus?.(); };
  }, [onClose]);
  const live = !!loc.live && !loc.live.stopped && loc.live.until > Date.now();
  const ended = !!loc.live && !live;
  const title = loc.live ? 'Live location' : 'Location';
  return createPortal(
    <div className="loc-viewer" role="dialog" aria-modal="true" aria-label={title} ref={ref}>
      <header className="lv-head">
        <button className="icon-btn" aria-label="Close" onClick={onClose}><Icon name="close" /></button>
        <div><h2>{title}</h2>{loc.label && <small>{loc.label}</small>}</div>
      </header>
      <div className="lv-map">
        {failed ? (
          <div className="lv-fallback"><span className={`loc-pin${live ? ' live' : ''}`}><Icon name="pinMap" size={44} filled /></span><p>The map could not load{navigator.onLine === false ? ' (you are offline)' : ''}. The pin shows the last known spot.</p></div>
        ) : (
          <Suspense fallback={<div className="lv-fallback"><span className="vp-spin" style={{ position: 'static', display: 'inline-block' }} /></div>}>
            <LiveMap lat={loc.lat} lng={loc.lng} accuracy={loc.accuracy} live={live} onFail={() => setFailed(true)} />
          </Suspense>
        )}
      </div>
      <footer className="lv-foot">
        <div className="lv-status" role="status" aria-live="polite">
          <strong>{live ? 'Sharing live' : ended ? 'Live location ended' : 'Shared location'}</strong>
          <small>
            {loc.live && live && <>Last updated <b data-testid="lv-ago">{fmtAgo(Date.now() - loc.live.updatedAt)}</b> · {fmtLeft(loc.live.until - Date.now())}</>}
            {ended && <>Last seen {fmtAgo(Date.now() - loc.live!.updatedAt)}</>}
            {!loc.live && <>{loc.lat.toFixed(5)}, {loc.lng.toFixed(5)}</>}
            {loc.accuracy ? ` · accurate to ~${loc.accuracy} m` : ''}
          </small>
        </div>
        <div className="lv-actions">
          <a className="btn" href={mapsUrl(loc.lat, loc.lng)} target="_blank" rel="noopener noreferrer"><Icon name="pinMap" size={16} /> Open in Maps</a>
          {live && mine && <button className="btn btn-danger" onClick={onStop}>Stop sharing</button>}
        </div>
        {live && mine && <small className="hint">Sharing continues only while MYYCHAT stays open on this device.</small>}
      </footer>
    </div>,
    document.body,
  );
}
