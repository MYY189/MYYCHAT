import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

/** Leaflet map on OpenStreetMap raster tiles (https://tile.openstreetmap.org). Loaded lazily; see LocationViewer. */
export default function LiveMap({ lat, lng, accuracy, live, onFail }: { lat: number; lng: number; accuracy?: number; live: boolean; onFail: () => void }) {
  const el = useRef<HTMLDivElement>(null);
  const st = useRef<{ map: L.Map; marker: L.Marker; circle: L.Circle; first: boolean } | null>(null);
  const failRef = useRef(onFail);
  failRef.current = onFail;
  const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

  useEffect(() => {
    if (!el.current) return;
    const map = L.map(el.current, { center: [lat, lng], zoom: 16, zoomControl: true, attributionControl: true });
    let loaded = 0, errors = 0;
    const layer = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors', crossOrigin: false }).addTo(map);
    layer.on('tileload', () => { loaded++; });
    layer.on('tileerror', () => { errors++; if (!loaded && errors >= 3) failRef.current(); });
    const t = window.setTimeout(() => { if (!loaded) failRef.current(); }, 10000);
    const marker = L.marker([lat, lng], { icon: L.divIcon({ className: 'lm-pin', html: `<span class="lm-dot${live ? ' live' : ''}"></span>`, iconSize: [22, 22], iconAnchor: [11, 11] }), keyboard: false }).addTo(map);
    const circle = L.circle([lat, lng], { radius: accuracy ?? 0, weight: 1, color: '#1fa855', fillColor: '#1fa855', fillOpacity: 0.15, interactive: false }).addTo(map);
    st.current = { map, marker, circle, first: true };
    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(el.current);
    return () => { window.clearTimeout(t); ro.disconnect(); map.remove(); st.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const s = st.current;
    if (!s) return;
    const ll = L.latLng(lat, lng);
    s.marker.setLatLng(ll);
    s.circle.setLatLng(ll).setRadius(accuracy ?? 0);
    const dot = s.marker.getElement()?.querySelector('.lm-dot');
    dot?.classList.toggle('live', live);
    if (!s.map.getBounds().pad(-0.2).contains(ll)) s.map.panTo(ll, { animate: !reduce, duration: 0.8 });
  }, [lat, lng, accuracy, live, reduce]);

  return <div ref={el} className="lm-map" data-testid="live-map" />;
}
