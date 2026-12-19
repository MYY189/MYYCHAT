import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useContacts } from '../contexts/ContactsContext';
import { useRealtime } from '../contexts/RealtimeContext';
import { Dialog } from './Dialog';
import { useCall } from '../contexts/CallContext';
import { useMe } from '../contexts/AuthContext';
import { Avatar } from './Avatar';
import { Icon } from './Icon';
import { MediaView } from './MediaView';
import { Whiteboard } from './Whiteboard';
import { fmtElapsed } from '../lib/util';

function useNow(active: boolean) {
  const [n, setN] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    const t = window.setInterval(() => setN(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [active]);
  return n;
}

function AddPerson({ peerId, onPick, onClose }: { peerId: number; onPick: (id: number, name: string) => void; onClose: () => void }) {
  const { contacts } = useContacts();
  const rt = useRealtime();
  const list = contacts.map((x) => x.user).filter((u) => u.id !== peerId);
  return (
    <Dialog title="Add someone to this call" onClose={onClose}>
      <p className="hint">The call becomes a meeting so everyone can join. People who are offline can't be added.</p>
      {list.length === 0 ? <p className="hint">You have no other contacts yet.</p> : (
        <ul className="plist pick-list">
          {list.map((u) => {
            const online = !!rt.presence[u.id]?.online;
            return (
              <li key={u.id}>
                <Avatar name={u.name} src={u.avatar_url} id={u.id} size={36} online={online} />
                <span className="pname">{u.name}<small className="hint">{online ? 'Online' : 'Offline'}</small></span>
                <button className="btn btn-sm btn-primary" disabled={!online} title={online ? undefined : `${u.name} is offline`} onClick={() => onPick(u.id, u.name)}>{online ? 'Add' : 'Offline'}</button>
              </li>
            );
          })}
        </ul>
      )}
    </Dialog>
  );
}

function GroupInviteCard() {
  const c = useCall();
  const nav = useNavigate();
  const inv = c.groupInvite;
  if (!inv) return null;
  return (
    <div className="group-invite" role="alertdialog" aria-label="Group call invitation">
      <Icon name="users" size={22} />
      <div className="grow"><strong>{inv.fromName} invited you to a group call</strong><small className="hint">{inv.title}</small></div>
      <button className="btn btn-sm" onClick={c.dismissGroupInvite}>Decline</button>
      <button className="btn btn-sm btn-primary" onClick={() => { const code = inv.code; c.dismissGroupInvite(); if (c.call.phase !== 'idle') c.hangup(); nav(`/meet/${code}`); }}>Join</button>
    </div>
  );
}

export function CallOverlay() {
  const nav = useNavigate();
  const [adding, setAdding] = useState(false);
  const c = useCall();
  const me = useMe();
  const { call } = c;
  const [board, setBoard] = useState(false);
  const [devMenu, setDevMenu] = useState(false);
  const now = useNow(call.phase === 'active');

  const { main, screen } = useMemo(() => {
    const s = c.remoteStreams;
    let screenS: MediaStream | null = null;
    if (c.remoteMedia.screen) screenS = s.find((x) => x.getAudioTracks().length === 0 && x.getVideoTracks().length > 0) ?? (s.length > 1 ? s[s.length - 1] : null);
    const mainS = s.find((x) => x !== screenS) ?? null;
    return { main: mainS, screen: screenS };
  }, [c.remoteStreams, c.remoteMedia.screen]);

  if (call.phase === 'idle') return <GroupInviteCard />;

  if (call.phase === 'incoming') {
    return (
      <div className="ring" role="alertdialog" aria-label={`Incoming ${call.video ? 'video' : 'voice'} call from ${call.peerName}`}>
        <span className="ring-av"><Avatar name={call.peerName} id={call.peerId} size={56} /></span>
        <div className="ring-text">
          <small><Icon name={call.video ? 'video' : 'phone'} size={13} /> Incoming {call.video ? 'video' : 'voice'} call</small>
          <strong>{call.peerName}</strong>
        </div>
        <div className="ring-actions">
          <button type="button" className="call-pill decline" aria-label="Decline call" onClick={c.reject}><Icon name="hangup" size={20} filled /><span>Decline</span></button>
          <button type="button" className="call-pill accept" aria-label="Accept call" onClick={() => void c.accept()}><Icon name={call.video ? 'video' : 'phone'} size={20} /><span>Accept</span></button>
        </div>
      </div>
    );
  }

  const status = call.phase === 'outgoing' ? 'Calling…' : call.phase === 'connecting' ? 'Connecting…' : fmtElapsed(now - (call.startedAt ?? now));
  const showRemoteVideo = c.remoteMedia.video || !!screen;
  const bigStream = screen ?? (c.remoteMedia.video ? main : null);

  return (
    <div className="call" role="dialog" aria-label={`Call with ${call.peerName}`}>
      <div className={`call-stage ${board ? 'with-board' : ''}`}>
        <div className="call-view">
          {bigStream && showRemoteVideo ? <MediaView stream={bigStream} contain={!!screen} className="call-big" /> : (
            <div className="call-idle">
              <span className={`call-halo ${call.phase === 'active' ? '' : 'pulse'}`}><Avatar name={call.peerName} id={call.peerId} size={120} /></span>
              <h2>{call.peerName}</h2>
              <p className="call-state" aria-live="polite">{status}</p>
            </div>
          )}
          {/* audio of the remote main stream always plays */}
          {main && !(bigStream === main) && <MediaView stream={main} className="sr-video" />}
          <div className="call-meta">
            <span className="chip"><Icon name="lock" size={14} /> Encrypted peer-to-peer media</span>
            <span className="chip">{status}</span>
            {!c.remoteMedia.audio && <span className="chip warn"><Icon name="micOff" size={14} /> {call.peerName} is muted</span>}
          </div>
          {c.localStream && (
            <div className="call-pip">
              {c.camOn ? <MediaView stream={c.localStream} muted mirror /> : <Avatar name={me.name} src={me.avatar_url} id={me.id} size={48} />}
            </div>
          )}
          {c.screenStream && <div className="call-banner">You are sharing your screen</div>}
        </div>
        {board && (
          <aside className="call-board">
            <Whiteboard userId={me.id} shared={c.strokes} canEditShared onShared={c.whiteboard} title="Whiteboard" onBack={() => setBoard(false)} />
          </aside>
        )}
      </div>
      <div className="call-controls" role="toolbar" aria-label="Call controls">
        <button className={`round-btn ${c.micOn ? '' : 'off'}`} aria-pressed={!c.micOn} aria-label={c.micOn ? 'Mute microphone' : 'Unmute microphone'} onClick={c.toggleMic}><Icon name={c.micOn ? 'mic' : 'micOff'} /></button>
        <button className={`round-btn ${c.camOn ? '' : 'off'}`} aria-pressed={!c.camOn} aria-label={c.camOn ? 'Turn camera off' : 'Turn camera on'} onClick={() => void c.toggleCam()}><Icon name={c.camOn ? 'video' : 'videoOff'} /></button>
        <button className={`round-btn ${c.screenStream ? 'on' : ''}`} aria-pressed={!!c.screenStream} aria-label={c.screenStream ? 'Stop sharing screen' : 'Share screen'} onClick={() => void c.toggleScreen()}><Icon name="screen" /></button>
        {call.phase === 'active' && <button className="round-btn" aria-label="Add someone to the call" title="Add someone" onClick={() => setAdding(true)}><Icon name="plus" /></button>}
        <button className={`round-btn ${board ? 'on' : ''}`} aria-pressed={board} aria-label="Whiteboard" onClick={() => setBoard((b) => !b)}><Icon name="board" /></button>
        <div className="menu-anchor">
          <button className="round-btn" aria-label="Switch microphone or camera" aria-expanded={devMenu} onClick={() => { setDevMenu((v) => !v); void c.refreshDevices(); }}><Icon name="switch" /></button>
          {devMenu && (
            <div className="popover up" role="dialog" aria-label="Devices">
              <label className="field"><span>Microphone</span>
                <select onChange={(e) => void c.switchDevice('mic', e.target.value)} defaultValue="">
                  <option value="" disabled>Choose…</option>
                  {c.devices.mics.map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || `Microphone ${i + 1}`}</option>)}
                </select>
              </label>
              <label className="field"><span>Camera</span>
                <select onChange={(e) => void c.switchDevice('cam', e.target.value)} defaultValue="">
                  <option value="" disabled>Choose…</option>
                  {c.devices.cams.map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || `Camera ${i + 1}`}</option>)}
                </select>
              </label>
            </div>
          )}
        </div>
        <span className="call-sep" aria-hidden="true" />
        <button type="button" className="call-end" aria-label="End call" onClick={c.hangup}><Icon name="hangup" size={22} filled /><span>End call</span></button>
      </div>
      {adding && (
        <AddPerson
          peerId={call.peerId}
          onClose={() => setAdding(false)}
          onPick={(id, name) => { setAdding(false); void c.addToCall(id, name).then((code) => { if (code) nav(`/meet/${code}`); }); }}
        />
      )}
      <GroupInviteCard />
    </div>
  );
}
