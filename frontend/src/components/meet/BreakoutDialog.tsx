import { useState } from 'react';
import type { Breakouts } from '../../api/types';
import type { MeetingParticipant } from '../../ws/types';
import { Dialog } from '../Dialog';
import { Avatar } from '../Avatar';

interface Props {
  parts: MeetingParticipant[];
  meId: number;
  state: Breakouts;
  onStart: (rooms: string[], assign?: Record<string, number | null>) => void;
  onMove: (userId: number, room: string) => void;
  onEnd: () => void;
  onClose: () => void;
}

export function BreakoutDialog({ parts, meId, state, onStart, onMove, onEnd, onClose }: Props) {
  const [count, setCount] = useState(2);
  const [mode, setMode] = useState<'auto' | 'manual'>('auto');
  const [names, setNames] = useState<string[]>([]);
  const [pick, setPick] = useState<Record<number, number | null>>({});
  const roomName = (i: number) => names[i]?.trim() || `Room ${i + 1}`;
  const roomsLabel = (id: string) => state.rooms.find((r) => r.id === id)?.name ?? 'Main room';

  if (state.active) {
    return (
      <Dialog title="Breakout rooms" onClose={onClose} wide footer={
        <>
          <button className="btn" onClick={onClose}>Close</button>
          <button className="btn btn-danger" onClick={() => { onEnd(); onClose(); }}>Close all rooms</button>
        </>
      }>
        <p className="hint">Rooms are open. People only see and hear others in their own room. Everyone returns to the main room when you close the rooms.</p>
        <ul className="plist bo-list">
          {parts.map((p) => {
            const room = state.assign[String(p.user_id)] ?? 'main';
            return (
              <li key={p.user_id}>
                <Avatar name={p.name} src={p.avatar_url} id={p.user_id} size={32} />
                <span className="pname">{p.name}{p.user_id === meId ? ' (you)' : ''}</span>
                <select aria-label={`Room for ${p.name}`} value={room} onChange={(e) => onMove(p.user_id, e.target.value)}>
                  <option value="main">Main room</option>
                  {state.rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                </select>
                <span className="sr-only">{roomsLabel(room)}</span>
              </li>
            );
          })}
        </ul>
      </Dialog>
    );
  }

  const movable = parts.filter((p) => p.role === 'participant');
  return (
    <Dialog title="Create breakout rooms" onClose={onClose} wide footer={
      <>
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" disabled={movable.length === 0 && mode === 'auto'} onClick={() => {
          const rooms = Array.from({ length: count }, (_, i) => roomName(i));
          if (mode === 'auto') onStart(rooms);
          else onStart(rooms, Object.fromEntries(Object.entries(pick).filter(([, v]) => v !== null && v !== undefined)) as Record<string, number | null>);
          onClose();
        }}>Open rooms</button>
      </>
    }>
      <div className="form">
        <label className="field"><span>Number of rooms</span>
          <input type="number" min={2} max={10} value={count} onChange={(e) => setCount(Math.max(2, Math.min(10, Number(e.target.value) || 2)))} />
        </label>
        <div className="grid2 bo-names">
          {Array.from({ length: count }, (_, i) => (
            <label key={i} className="field"><span>Room {i + 1} name</span>
              <input maxLength={30} placeholder={`Room ${i + 1}`} value={names[i] ?? ''} onChange={(e) => setNames((n) => { const c = [...n]; c[i] = e.target.value; return c; })} />
            </label>
          ))}
        </div>
        <div className="seg" role="radiogroup" aria-label="How to assign people">
          <button type="button" role="radio" aria-checked={mode === 'auto'} className={mode === 'auto' ? 'on' : ''} onClick={() => setMode('auto')}>Assign automatically</button>
          <button type="button" role="radio" aria-checked={mode === 'manual'} className={mode === 'manual' ? 'on' : ''} onClick={() => setMode('manual')}>Choose myself</button>
        </div>
        {mode === 'auto' ? (
          <p className="hint">{movable.length} participant{movable.length === 1 ? '' : 's'} will be spread evenly. Hosts and co-hosts stay in the main room and can visit rooms later.</p>
        ) : (
          <ul className="plist bo-list">
            {parts.map((p) => (
              <li key={p.user_id}>
                <Avatar name={p.name} src={p.avatar_url} id={p.user_id} size={32} />
                <span className="pname">{p.name}{p.user_id === meId ? ' (you)' : ''}</span>
                <select aria-label={`Room for ${p.name}`} value={pick[p.user_id] ?? ''} onChange={(e) => setPick((x) => ({ ...x, [p.user_id]: e.target.value === '' ? null : Number(e.target.value) }))}>
                  <option value="">Main room</option>
                  {Array.from({ length: count }, (_, i) => <option key={i} value={i}>{roomName(i)}</option>)}
                </select>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Dialog>
  );
}
