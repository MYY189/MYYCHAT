import { useSyncExternalStore } from 'react';
import type { DecMsg } from '../contexts/RealtimeContext';

export const LIVE_DURATIONS = [
  { ms: 15 * 60_000, label: '15 minutes', short: '15 min' },
  { ms: 60 * 60_000, label: '1 hour', short: '1 hour' },
  { ms: 8 * 3600_000, label: '8 hours', short: '8 hours' },
] as const;

/** Why can't we read the location? Returns a plain-language reason, or null if it should work. */
export function geoUnavailableReason(): string | null {
  if (typeof window !== 'undefined' && window.isSecureContext === false) return 'Location needs a secure (HTTPS) connection. Open MYYCHAT over https:// to share your location.';
  if (typeof navigator === 'undefined' || !navigator.geolocation) return 'This browser or device does not support location sharing.';
  return null;
}
export function describeGeoError(e: { code: number; PERMISSION_DENIED?: number; POSITION_UNAVAILABLE?: number; TIMEOUT?: number }): string {
  if (e.code === 1) return 'Location permission is blocked. Allow location for this site in your browser settings, then try again.';
  if (e.code === 2) return 'Your position is unavailable. Check that location services are turned on for your device.';
  if (e.code === 3) return 'Finding your location took too long. Move to an open area or check your connection, then try again.';
  return 'Could not get your location.';
}

export const liveActive = (m: DecMsg) => !!m.payload?.location?.live && !m.payload.location.live.stopped && m.payload.location.live.until > Date.now();
export function mapsUrl(lat: number, lng: number) {
  return `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=17/${lat}/${lng}`;
}
export function fmtAgo(ms: number) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 5) return 'just now';
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
}
export function fmtLeft(ms: number) {
  const m = Math.max(1, Math.ceil(ms / 60_000));
  if (m < 60) return `${m} min left`;
  const h = Math.floor(m / 60), r = m % 60;
  return r ? `${h} h ${r} min left` : `${h} h left`;
}
export function distanceM(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(x)));
}
/** Battery-aware cadence: 15 s while moving, 60 s when barely moving. */
export const MOVING_EVERY = 15_000;
export const IDLE_EVERY = 60_000;
export const MOVE_THRESHOLD_M = 25;

/* tiny status store so the banner can show what the agent is doing (e.g. permission lost) */
export interface AgentStatus { error: string | null; lastSent: number; idle: boolean }
let status: AgentStatus = { error: null, lastSent: 0, idle: false };
const subs = new Set<() => void>();
export function setAgentStatus(p: Partial<AgentStatus>) {
  const next = { ...status, ...p };
  if (next.error === status.error && next.lastSent === status.lastSent && next.idle === status.idle) return;
  status = next;
  subs.forEach((f) => f());
}
export function useAgentStatus(): AgentStatus {
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => status);
}
