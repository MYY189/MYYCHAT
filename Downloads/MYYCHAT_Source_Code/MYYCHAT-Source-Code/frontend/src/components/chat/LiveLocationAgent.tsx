import { useEffect, useRef } from 'react';
import { useRealtime, type DecMsg } from '../../contexts/RealtimeContext';
import { useMe } from '../../contexts/AuthContext';
import { describeGeoError, distanceM, IDLE_EVERY, MOVE_THRESHOLD_M, MOVING_EVERY, setAgentStatus } from '../../lib/liveLocation';

const mineLive = (all: Record<number, DecMsg[]>, meId: number): DecMsg[] =>
  Object.values(all).flat().filter((m) => m.sender_id === meId && m.id > 0 && !m.deleted && m.payload?.location?.live && !m.payload.location.live.stopped && m.payload.location.live.until > Date.now());

/**
 * Keeps my live-location messages up to date while the app is open (nothing runs when it is closed).
 * Battery-aware: sends every 15 s while I am moving, backs off to 60 s when I have barely moved.
 */
export function LiveLocationAgent() {
  const rt = useRealtime();
  const me = useMe();
  const msgsRef = useRef(rt.messages);
  msgsRef.current = rt.messages;
  const rtRef = useRef(rt);
  rtRef.current = rt;
  const last = useRef(new Map<number, { at: number; lat: number; lng: number }>());
  const pos = useRef<GeolocationPosition | null>(null);
  const hasLive = mineLive(rt.messages, me.id).length > 0;

  useEffect(() => {
    if (!hasLive) { setAgentStatus({ error: null, idle: false }); return; }
    if (!navigator.geolocation) { setAgentStatus({ error: 'This browser cannot share location.' }); return; }
    const w = navigator.geolocation.watchPosition(
      (p) => { pos.current = p; setAgentStatus({ error: null }); },
      (e) => setAgentStatus({ error: describeGeoError(e) }),
      { enableHighAccuracy: true, maximumAge: 5000 },
    );
    const t = window.setInterval(() => {
      const p = pos.current;
      if (!p) return;
      const here = { lat: p.coords.latitude, lng: p.coords.longitude };
      let idle = false;
      for (const m of mineLive(msgsRef.current, me.id)) {
        const l = m.payload!.location!;
        const prev = last.current.get(m.id);
        const moved = !prev || distanceM(prev, here) > MOVE_THRESHOLD_M;
        idle = !moved;
        if (prev && Date.now() - prev.at < (moved ? MOVING_EVERY : IDLE_EVERY) - 500) continue;
        last.current.set(m.id, { at: Date.now(), ...here });
        void rtRef.current.updatePayload(m, { ...m.payload!, location: { ...l, ...here, accuracy: Math.round(p.coords.accuracy), live: { ...l.live!, updatedAt: Date.now() } } }).then((ok) => { if (ok) setAgentStatus({ lastSent: Date.now() }); });
      }
      setAgentStatus({ idle });
    }, 3000);
    return () => { navigator.geolocation.clearWatch(w); window.clearInterval(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasLive]);
  return null;
}
