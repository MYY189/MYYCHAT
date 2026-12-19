import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { meetApi } from '../api/endpoints';
import { errMessage } from '../api/client';
import { NO_BREAKOUTS, type Breakouts, type IceServer, type Meeting, type MeetingRole, type Stroke, type WbAction } from '../api/types';
import type { MeetingFrame, MeetingParticipant } from '../ws/types';
import { createMeetingSocket, type MeetingSocket } from '../ws/meeting';
import { PeerLink, getUserMediaSafe, stopStream, connectionLabel, type LocalTrack } from '../lib/webrtc';
import { useMe } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { Avatar } from '../components/Avatar';
import { MentionBox } from '../components/MentionBox';
import { RichText } from '../components/RichText';
import { Icon } from '../components/Icon';
import { Loading, Logo } from '../components/Feedback';
import { Whiteboard, applyWb } from '../components/Whiteboard';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { fmtElapsed, fmtTime, saveBlob } from '../lib/util';
import { MeetingRecorder, recordingSupported, type RecSources } from '../lib/meetRecorder';
import { speechSupported, useSpeech } from '../lib/speech';
import { BreakoutDialog } from '../components/meet/BreakoutDialog';
import { MeetNotes, notesToText, type MeetNote } from '../components/meet/MeetNotes';
import { useNotes } from '../contexts/NotesContext';

const roomOf = (b: Breakouts, uid: number): string => (b.active ? b.assign[String(uid)] ?? 'main' : 'main');
interface Cap { name: string; text: string; final: boolean; at: number }

type Phase = 'lobby' | 'joining' | 'waiting' | 'live' | 'ended' | 'denied' | 'error';
type Panel = 'people' | 'chat' | 'notes' | 'board' | null;
interface ChatLine {
  id: number;
  user_id: number;
  name: string;
  text: string;
  at: string;
}
interface RemoteMedia {
  streams: MediaStream[];
  state: RTCPeerConnectionState | 'new';
}

function VideoEl({ stream, muted, className, contain }: { stream: MediaStream | null; muted?: boolean; className?: string; contain?: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el && el.srcObject !== stream) el.srcObject = stream;
  }, [stream]);
  return <video ref={ref} className={className} autoPlay playsInline muted={muted} style={contain ? { objectFit: 'contain' } : undefined} />;
}

const hasLiveVideo = (s: MediaStream | null | undefined) => !!s && s.getVideoTracks().some((t) => t.enabled && t.readyState === 'live' && !t.muted);

/** People without `on_stage` (older servers) count as on stage. */
function onStageNow(parts: MeetingParticipant[], uid: number): boolean {
  return parts.find((x) => x.user_id === uid)?.on_stage !== false;
}
/** Two audience members never connect to each other, which keeps a 50 person meeting light. */
function shouldLink(parts: MeetingParticipant[], a: number, b: number): boolean {
  return onStageNow(parts, a) || onStageNow(parts, b);
}

function Tile({
  p, me, stream, screen, handRank, pinned, big, state, onPin,
}: {
  p: MeetingParticipant; me: boolean; stream: MediaStream | null; screen: MediaStream | null; handRank: number; pinned: boolean; big?: boolean;
  state?: RTCPeerConnectionState | 'new'; onPin: () => void;
}) {
  const showScreen = !!screen && p.sharing;
  const media = showScreen ? screen : stream;
  const camOn = showScreen || (p.video && hasLiveVideo(stream));
  return (
    <div className={`tile${big ? ' tile-big' : ''}${pinned ? ' pinned' : ''}${handRank >= 0 ? ' hand-up' : ''}`}>
      {camOn ? <VideoEl stream={media} muted={me} className={`tile-video${me && !showScreen ? ' mirror' : ''}`} contain={showScreen} /> : (
        <>
          <div className="tile-avatar"><Avatar name={p.name} src={p.avatar_url} id={p.user_id} size={big ? 112 : 72} /></div>
          {!me && stream && <VideoEl stream={stream} className="tile-audio" />}
        </>
      )}
      <div className="tile-label">
        <span className="tile-name">{me ? `${p.name} (you)` : p.name}</span>
        {p.role !== 'participant' && <span className="role-chip">{p.role === 'host' ? 'Host' : 'Co-host'}</span>}
        {!p.audio && <span className="tile-flag off" title="Muted"><Icon name="mic" size={14} /></span>}
        {p.sharing && <span className="tile-flag" title="Sharing screen"><Icon name="screen" size={14} /></span>}
      </div>
      {handRank >= 0 && (
        <div className="tile-hand" title="Hand raised">
          <Icon name="hand" size={18} /> <b>{handRank + 1}</b>
        </div>
      )}
      {!me && state && state !== 'connected' && <div className="tile-conn">{connectionLabel(state)}</div>}
      <button type="button" className="tile-pin icon-btn" aria-label={pinned ? 'Unpin' : 'Pin'} title={pinned ? 'Unpin' : 'Pin'} onClick={onPin}>
        <Icon name="pin" size={16} filled={pinned} />
      </button>
    </div>
  );
}

export function MeetRoom() {
  const { code = '' } = useParams();
  const nav = useNavigate();
  const me = useMe();
  const toast = useToast();

  const [phase, setPhase] = useState<Phase>('lobby');
  const [err, setErr] = useState<string | null>(null);
  const [endReason, setEndReason] = useState('');
  const [meeting, setMeeting] = useState<Meeting | null>(null);
  const [role, setRole] = useState<MeetingRole>('participant');
  const [parts, setParts] = useState<MeetingParticipant[]>([]);
  const [hands, setHands] = useState<number[]>([]);
  const [waiting, setWaiting] = useState<{ user_id: number; name: string }[]>([]);
  const [locked, setLocked] = useState(false);
  const [startedAt, setStartedAt] = useState<number>(Date.now());
  const [now, setNow] = useState(Date.now());
  const [wb, setWb] = useState<Stroke[]>([]);
  const [chat, setChat] = useState<ChatLine[]>([]);
  const [unread, setUnread] = useState(0);
  const [panel, setPanel] = useState<Panel>(null);
  const [notes, setNotes] = useState<MeetNote[]>([]);
  const [notesLocked, setNotesLocked] = useState(false);
  const [notesNew, setNotesNew] = useState(0);
  const myNotes = useNotes();
  const [view, setView] = useState<'grid' | 'speaker'>('grid');
  const [pin, setPin] = useState<number | null>(null);
  const [remote, setRemote] = useState<Record<number, RemoteMedia>>({});
  const [conn, setConn] = useState<'connecting' | 'open' | 'closed'>('connecting');
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [mic, setMic] = useState(true);
  const [cam, setCam] = useState(true);
  const [sharing, setSharing] = useState(false);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [screenStream, setScreenStream] = useState<MediaStream | null>(null);
  const [mediaErr, setMediaErr] = useState<string | null>(null);
  const [chatText, setChatText] = useState('');
  const [breakouts, setBreakouts] = useState<Breakouts>(NO_BREAKOUTS);
  const [captionsOn, setCaptionsOn] = useState(false);
  const [transcriptOn, setTranscriptOn] = useState(false);
  const [showCaps, setShowCaps] = useState(true);
  const [caps, setCaps] = useState<Record<number, Cap>>({});
  const [showRooms, setShowRooms] = useState(false);
  const [recording, setRecording] = useState<{ on: boolean; by: string }>({ on: false, by: '' });
  const [myRec, setMyRec] = useState<{ since: number } | null>(null);
  const [shareAsk, setShareAsk] = useState<string | null>(null);
  const [maxStage, setMaxStage] = useState(8);
  const wasOnStage = useRef(true);
  const prevStage = useRef(new Map<number, boolean>());
  const recRef = useRef<MeetingRecorder | null>(null);
  const recData = useRef<() => RecSources>(() => ({ tiles: [], audio: [], title: '' }));

  const localRef = useRef<MediaStream | null>(null);
  const screenRef = useRef<MediaStream | null>(null);
  const sockRef = useRef<MeetingSocket | null>(null);
  const peers = useRef(new Map<number, PeerLink>());
  const iceRef = useRef<IceServer[]>([]);
  const micRef = useRef(true);
  const camRef = useRef(true);
  const chatId = useRef(0);
  const panelRef = useRef<Panel>(null);
  const meetingRef = useRef<Meeting | null>(null);
  const chatEnd = useRef<HTMLDivElement>(null);
  const handleRef = useRef<(f: MeetingFrame) => void>(() => {});
  const breakoutsRef = useRef<Breakouts>(NO_BREAKOUTS);
  const partsRef = useRef<MeetingParticipant[]>([]);
  breakoutsRef.current = breakouts;
  partsRef.current = parts;
  const stopShareRef = useRef<() => void>(() => {});
  const phaseRef = useRef<Phase>('lobby');
  phaseRef.current = phase;
  panelRef.current = panel;
  meetingRef.current = meeting;

  const isHost = role === 'host';
  const isMod = role === 'host' || role === 'cohost';
  const canShare = isMod || (parts.find((x) => x.user_id === me.id)?.can_share ?? (meeting?.settings.allow_screen_share ?? 'all') === 'all');
  const canDraw = isMod || (meeting?.settings.allow_whiteboard_edit ?? 'all') === 'all';

  // ---- local media -------------------------------------------------------
  const startPreview = useCallback(async () => {
    try {
      const s = await getUserMediaSafe(true);
      localRef.current = s;
      setLocalStream(s);
      setMediaErr(s.getVideoTracks().length ? null : 'No camera found. You can still join with audio.');
    } catch {
      setMediaErr('Camera and microphone are unavailable. You will join as a listener.');
    }
  }, []);

  useEffect(() => {
    void startPreview();
    return () => {
      void recRef.current?.stop();
      stopStream(localRef.current);
      stopStream(screenRef.current);
      for (const p of peers.current.values()) p.close();
      peers.current.clear();
      sockRef.current?.stop();
    };
  }, [startPreview]);

  useEffect(() => {
    localRef.current?.getAudioTracks().forEach((t) => (t.enabled = mic));
    micRef.current = mic;
  }, [mic, localStream]);
  useEffect(() => {
    localRef.current?.getVideoTracks().forEach((t) => (t.enabled = cam));
    camRef.current = cam;
  }, [cam, localStream]);

  useEffect(() => {
    if (phase !== 'live') return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [phase]);

  useEffect(() => {
    if (panel === 'notes') setNotesNew(0);
  }, [panel, notes.length]);

  useEffect(() => {
    if (panel === 'chat') {
      setUnread(0);
      chatEnd.current?.scrollIntoView({ block: 'end' });
    }
  }, [panel, chat]);

  const sendState = useCallback((audio: boolean, video: boolean) => {
    sockRef.current?.send({ type: 'media.state', audio, video });
  }, []);

  // ---- peers -------------------------------------------------------------
  const localTracks = useCallback((): LocalTrack[] => {
    const out: LocalTrack[] = [];
    if (!onStageNow(partsRef.current, me.id)) return out; // the audience only watches and listens
    const l = localRef.current;
    if (l) {
      for (const t of l.getAudioTracks()) out.push({ key: 'mic', track: t, stream: l });
      for (const t of l.getVideoTracks()) out.push({ key: 'cam', track: t, stream: l });
    }
    const s = screenRef.current;
    if (s) for (const t of s.getVideoTracks()) out.push({ key: 'screen', track: t, stream: s });
    return out;
  }, [me.id]);

  const dropPeer = useCallback((uid: number) => {
    peers.current.get(uid)?.close();
    peers.current.delete(uid);
    setRemote((r) => {
      const { [uid]: _gone, ...rest } = r;
      void _gone;
      return rest;
    });
  }, []);

  const makePeer = useCallback((uid: number, polite: boolean) => {
    const link = new PeerLink({
      polite,
      iceServers: iceRef.current,
      send: (kind, data) => sockRef.current?.send({ type: 'signal', to_user_id: uid, kind, data }),
      initialTracks: localTracks,
      onStreams: (streams) => setRemote((r) => ({ ...r, [uid]: { streams, state: r[uid]?.state ?? 'new' } })),
      onState: (state) => setRemote((r) => ({ ...r, [uid]: { streams: r[uid]?.streams ?? [], state } })),
    });
    peers.current.set(uid, link);
    return link;
  }, [localTracks]);

  // ---- stage: connect only where someone sends, and start or stop sending when the host moves me ----
  useEffect(() => {
    if (phase !== 'live') return;
    const mineOn = onStageNow(parts, me.id);
    for (const [uid] of [...peers.current]) if (!shouldLink(parts, me.id, uid)) dropPeer(uid);
    if (mineOn !== wasOnStage.current) {
      wasOnStage.current = mineOn;
      if (mineOn) {
        for (const link of peers.current.values()) for (const t of localTracks()) link.addLocal(t);
        sendState(micRef.current && !!localRef.current?.getAudioTracks().length, camRef.current && !!localRef.current?.getVideoTracks().length);
        toast.success('You are on stage. People can now see and hear you.');
      } else {
        stopShareRef.current();
        for (const link of peers.current.values()) for (const k of ['mic', 'cam', 'screen']) link.removeLocal(k);
        sendState(false, false);
        toast.info('You moved to the audience. Your mic and camera are off.');
      }
    }
    // Only people whose link status just changed get a new link. People who just joined connect to us themselves.
    const prev = prevStage.current;
    const mine = roomOf(breakoutsRef.current, me.id);
    for (const p of parts) {
      if (p.user_id === me.id || peers.current.has(p.user_id) || roomOf(breakoutsRef.current, p.user_id) !== mine) continue;
      if (!prev.has(p.user_id) || me.id > p.user_id || !shouldLink(parts, me.id, p.user_id)) continue;
      const before = (prev.get(me.id) ?? true) || (prev.get(p.user_id) ?? true);
      if (!before) makePeer(p.user_id, false);
    }
    prevStage.current = new Map(parts.map((x) => [x.user_id, x.on_stage !== false]));
  }, [parts, phase, me.id, dropPeer, makePeer, localTracks, sendState]);

  // ---- frames ------------------------------------------------------------
  handleRef.current = (f: MeetingFrame) => {
    switch (f.type) {
      case 'meeting.state': {
        setRole(f.you.role);
        setLocked(f.locked);
        if (f.started_at) setStartedAt(new Date(f.started_at).getTime());
        if (!f.you.admitted) {
          setPhase('waiting');
          return;
        }
        for (const [uid] of peers.current) dropPeer(uid);
        setParts(f.participants);
        setHands(f.hands);
        setWaiting(f.waiting ?? []);
        setWb(f.whiteboard ?? []);
        setBreakouts(f.breakouts ?? NO_BREAKOUTS);
        setCaptionsOn(!!f.captions_on);
        setTranscriptOn(!!f.transcript_on);
        setRecording({ on: !!f.recording, by: '' });
        setNotes(f.notes ?? []);
        setNotesLocked(!!f.notes_locked);
        setMaxStage(f.max_stage ?? 8);
        setPhase('live');
        sendState(micRef.current && !!localRef.current?.getAudioTracks().length, camRef.current && !!localRef.current?.getVideoTracks().length);
        if (screenRef.current) sockRef.current?.send({ type: 'screenshare.state', sharing: true });
        breakoutsRef.current = f.breakouts ?? NO_BREAKOUTS;
        partsRef.current = f.participants;
        wasOnStage.current = onStageNow(f.participants, me.id);
        prevStage.current = new Map(f.participants.map((x) => [x.user_id, x.on_stage !== false]));
        for (const p of f.participants) {
          if (p.user_id !== me.id && roomOf(breakoutsRef.current, p.user_id) === roomOf(breakoutsRef.current, me.id) && shouldLink(f.participants, me.id, p.user_id)) makePeer(p.user_id, false);
        }
        break;
      }
      case 'breakout.state': {
        const b = f.breakouts;
        const was = roomOf(breakoutsRef.current, me.id);
        setBreakouts(b);
        breakoutsRef.current = b;
        const mine = roomOf(b, me.id);
        for (const [uid] of peers.current) if (roomOf(b, uid) !== mine) dropPeer(uid);
        // the lower user id starts the call; the other side answers when the offer arrives
        for (const p of partsRef.current) {
          if (p.user_id !== me.id && roomOf(b, p.user_id) === mine && !peers.current.has(p.user_id) && me.id < p.user_id && shouldLink(partsRef.current, me.id, p.user_id)) makePeer(p.user_id, false);
        }
        setCaps({});
        if (mine !== was) {
          const name = b.rooms.find((r) => r.id === mine)?.name;
          toast.info(mine === 'main' ? 'You are back in the main room' : `You are in ${name ?? 'a breakout room'}`);
        }
        break;
      }
      case 'caption':
        if (f.room !== roomOf(breakoutsRef.current, me.id) && f.user_id !== me.id) break;
        setCaps((c) => ({ ...c, [f.user_id]: { name: f.name, text: f.text, final: f.final, at: Date.now() } }));
        break;
      case 'captions.state':
        setCaptionsOn(f.on);
        toast.info(`${f.by} turned live captions ${f.on ? 'on' : 'off'}`);
        if (!f.on) setCaps({});
        break;
      case 'recording.state':
        setRecording({ on: f.on, by: f.by });
        toast.info(f.on ? `${f.by} started recording this meeting` : 'Recording stopped');
        break;
      case 'screen.requested':
        setShareAsk(f.by);
        break;
      case 'screen.stop':
        stopShareRef.current();
        toast.info(`${f.by} stopped your screen sharing`);
        break;
      case 'transcript.state':
        setTranscriptOn(f.on);
        toast.info(f.on ? 'The host is saving a transcript of this meeting' : 'Transcript saving stopped');
        break;
      case 'participant.joined':
      case 'participant.updated':
        setParts((l) => (l.some((x) => x.user_id === f.participant.user_id) ? l.map((x) => (x.user_id === f.participant.user_id ? f.participant : x)) : [...l, f.participant]));
        if (f.participant.user_id === me.id) setRole(f.participant.role);
        break;
      case 'participant.left':
        setParts((l) => l.filter((x) => x.user_id !== f.user_id));
        setHands((h) => h.filter((x) => x !== f.user_id));
        setPin((p) => (p === f.user_id ? null : p));
        dropPeer(f.user_id);
        setCaps((c) => { const { [f.user_id]: _x, ...r } = c; void _x; return r; });
        break;
      case 'hand.raised':
        setHands((h) => (h.includes(f.user_id) ? h : [...h, f.user_id]));
        break;
      case 'hand.lowered':
        setHands((h) => h.filter((x) => x !== f.user_id));
        break;
      case 'signal': {
        let link = peers.current.get(f.from_user_id);
        if (link && f.kind === 'offer' && link.pc.signalingState === 'have-local-offer' && me.id > f.from_user_id) {
          // simultaneous join: the higher id yields and becomes the polite side
          dropPeer(f.from_user_id);
          link = undefined;
        }
        if (!link) link = makePeer(f.from_user_id, true);
        void link.handleSignal(f.kind, f.data);
        break;
      }
      case 'chat':
        setChat((c) => [...c, { id: ++chatId.current, user_id: f.user_id, name: f.name, text: f.text, at: f.at }]);
        if (panelRef.current !== 'chat' && f.user_id !== me.id) setUnread((u) => u + 1);
        break;
      case 'notes.added':
        setNotes((n) => (n.some((x) => x.id === f.note.id) ? n : [...n, f.note]));
        if (panelRef.current !== 'notes' && f.note.user_id !== me.id) setNotesNew((u) => u + 1);
        break;
      case 'notes.updated':
        setNotes((n) => n.map((x) => (x.id === f.note.id ? f.note : x)));
        break;
      case 'notes.removed':
        setNotes((n) => n.filter((x) => x.id !== f.id));
        break;
      case 'notes.lock':
        setNotesLocked(f.locked);
        toast.info(f.locked ? `${f.by} locked the meeting notes` : `${f.by} unlocked the meeting notes`);
        break;
      case 'whiteboard.update':
        if (f.user_id !== me.id) setWb((w) => applyWb(w, f.action, f.stroke, f.id));
        break;
      case 'waiting':
        setWaiting((w) => (w.some((x) => x.user_id === f.user_id) ? w : [...w, { user_id: f.user_id, name: f.name }]));
        toast.info(`${f.name} is waiting to be admitted`);
        break;
      case 'admitted':
        sockRef.current?.reconnect();
        break;
      case 'denied':
        setPhase('denied');
        sockRef.current?.stop();
        break;
      case 'muted':
        setMic(false);
        toast.info('The host muted you');
        break;
      case 'removed':
        setEndReason('You were removed from the meeting by the host.');
        setPhase('ended');
        sockRef.current?.stop();
        break;
      case 'ended':
        setEndReason('The host ended this meeting for everyone.');
        setPhase('ended');
        sockRef.current?.stop();
        break;
      case 'locked':
        setLocked(f.locked);
        toast.info(f.locked ? 'Meeting locked' : 'Meeting unlocked');
        break;
      case 'error':
        if (f.detail) toast.error(f.detail);
        break;
    }
  };

  useEffect(() => {
    if (!parts.length) return;
    setWaiting((w) => w.filter((x) => !parts.some((p) => p.user_id === x.user_id)));
  }, [parts]);

  // ---- live captions ------------------------------------------------------
  const live = phase === 'live';
  const speechWanted = live && (captionsOn || transcriptOn) && mic && !!localStream?.getAudioTracks().length && speechSupported();
  const lastProblem = useRef('');
  useSpeech(
    speechWanted,
    (text, final) => {
      sockRef.current?.send({ type: 'caption', text, final });
      setCaps((c) => ({ ...c, [me.id]: { name: me.name, text, final, at: Date.now() } }));
    },
    (msg) => {
      if (lastProblem.current !== msg) {
        lastProblem.current = msg;
        toast.error(msg);
      }
    },
  );
  useEffect(() => {
    if (!live) return;
    const t = window.setInterval(() => {
      const cutoff = Date.now() - 6000;
      setCaps((c) => (Object.values(c).some((x) => x.at < cutoff) ? Object.fromEntries(Object.entries(c).filter(([, x]) => x.at >= cutoff)) : c));
    }, 1000);
    return () => window.clearInterval(t);
  }, [live]);

  // ---- join / leave ------------------------------------------------------
  const join = async (e?: FormEvent) => {
    e?.preventDefault();
    setPhase('joining');
    setErr(null);
    try {
      const r = await meetApi.join(code);
      setMeeting(r.meeting);
      setRole(r.role);
      iceRef.current = r.ice_servers;
      setStartedAt(Date.now());
      const sock = createMeetingSocket(code);
      sockRef.current = sock;
      sock.onFrame = (f) => handleRef.current(f);
      sock.onStatus = (s) => setConn(s === 'open' ? 'open' : s === 'connecting' ? 'connecting' : 'closed');
      sock.onClose = (c) => {
        if (c === 4403) {
          setEndReason(phaseRef.current === 'ended' ? '' : 'This meeting is not available to you (it ended, is locked, or you were removed).');
          setPhase('ended');
          return true;
        }
        if (c === 1000) {
          if (phaseRef.current !== 'ended') {
            setEndReason('The meeting has ended.');
            setPhase('ended');
          }
          return true;
        }
        return false;
      };
      setPhase(r.admitted ? 'live' : 'waiting');
      sock.start();
    } catch (x) {
      setErr(errMessage(x));
      setPhase('error');
    }
  };

  const cleanupAll = () => {
    for (const p of peers.current.values()) p.close();
    peers.current.clear();
    stopStream(localRef.current);
    stopStream(screenRef.current);
    sockRef.current?.stop();
  };
  const finishRecording = useCallback(async () => {
    const r = recRef.current;
    if (!r) return;
    recRef.current = null;
    setMyRec(null);
    try {
      const out = await r.stop();
      if (out.blob && out.blob.size) saveBlob(out.blob, `meeting-${code}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.webm`);
      toast.success(out.blob ? 'Recording saved to your downloads' : 'Recording saved to the file you chose');
    } catch {
      toast.error('The recording could not be saved');
    }
    sockRef.current?.send({ type: 'host.record', on: false });
  }, [code, toast]);
  const startRecording = async () => {
    if (!recordingSupported()) return toast.error('Your browser cannot record meetings. Use a recent Chrome, Edge or Firefox.');
    const r = new MeetingRecorder(() => recData.current());
    r.onError = (m) => { toast.error(m); void finishRecording(); };
    if (!(await r.chooseFile(`meeting-${code}.webm`))) return;
    try {
      recRef.current = r;
      sockRef.current?.send({ type: 'host.record', on: true }); // everyone is told before anything is captured
      await r.start();
      setMyRec({ since: Date.now() });
    } catch (e) {
      recRef.current = null;
      sockRef.current?.send({ type: 'host.record', on: false });
      toast.error(errMessage(e));
    }
  };
  const leave = async () => {
    await finishRecording();
    cleanupAll();
    nav('/');
  };

  // ---- controls ----------------------------------------------------------
  const toggleMic = () => {
    if (!localRef.current?.getAudioTracks().length) return toast.error('No microphone available');
    const v = !mic;
    setMic(v);
    micRef.current = v;
    localRef.current.getAudioTracks().forEach((t) => (t.enabled = v));
    sendState(v, camRef.current && !!localRef.current.getVideoTracks().length);
  };
  const toggleCam = async () => {
    const l = localRef.current;
    if (!l?.getVideoTracks().length) {
      try {
        const s = await getUserMediaSafe(true);
        const t = s.getVideoTracks()[0];
        if (!t) return toast.error('No camera found');
        const base = l ?? new MediaStream();
        base.addTrack(t);
        localRef.current = base;
        setLocalStream(base);
        for (const p of peers.current.values()) p.addLocal({ key: 'cam', track: t, stream: base });
        setCam(true);
        camRef.current = true;
        sendState(micRef.current, true);
      } catch (x) {
        toast.error(errMessage(x));
      }
      return;
    }
    const v = !cam;
    setCam(v);
    camRef.current = v;
    l.getVideoTracks().forEach((t) => (t.enabled = v));
    sendState(micRef.current && !!l.getAudioTracks().length, v);
  };
  const stopShare = useCallback(() => {
    const s = screenRef.current;
    if (!s) return;
    for (const p of peers.current.values()) p.removeLocal('screen');
    stopStream(s);
    screenRef.current = null;
    setScreenStream(null);
    setSharing(false);
    sockRef.current?.send({ type: 'screenshare.state', sharing: false });
  }, []);
  stopShareRef.current = stopShare;
  const toggleShare = async () => {
    if (sharing) return stopShare();
    if (!canShare) return toast.error('Only the host can share their screen in this meeting');
    try {
      const s = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      const t = s.getVideoTracks()[0];
      t.onended = () => stopShare();
      screenRef.current = s;
      setScreenStream(s);
      setSharing(true);
      for (const p of peers.current.values()) p.addLocal({ key: 'screen', track: t, stream: s });
      sockRef.current?.send({ type: 'screenshare.state', sharing: true });
    } catch (x) {
      if ((x as DOMException)?.name !== 'NotAllowedError') toast.error(errMessage(x));
    }
  };
  const myHand = hands.includes(me.id);
  const toggleHand = () => sockRef.current?.send({ type: myHand ? 'hand.lower' : 'hand.raise' });
  const sendChat = (e: FormEvent) => {
    e.preventDefault();
    const t = chatText.trim();
    if (!t) return;
    sockRef.current?.send({ type: 'chat', text: t });
    setChatText('');
  };
  const onShared = (action: WbAction, stroke?: Stroke, id?: string) => {
    setWb((w) => applyWb(w, action, stroke, id));
    sockRef.current?.send({ type: 'whiteboard.update', action, stroke, id });
  };
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(`${location.origin}/meet/${code}`);
      toast.success('Meeting link copied');
    } catch {
      toast.error('Could not copy the link');
    }
  };

  // ---- derived -----------------------------------------------------------
  const ordered = useMemo(() => {
    const mine = parts.find((p) => p.user_id === me.id);
    const rest = parts.filter((p) => p.user_id !== me.id);
    return mine ? [mine, ...rest] : rest;
  }, [parts, me.id]);
  const myRoom = roomOf(breakouts, me.id);
  const roomName = (id: string) => (id === 'main' ? 'Main room' : breakouts.rooms.find((r) => r.id === id)?.name ?? 'Room');
  const here = useMemo(() => ordered.filter((p) => roomOf(breakouts, p.user_id) === myRoom), [ordered, breakouts, myRoom]);
  const elsewhere = useMemo(() => ordered.filter((p) => roomOf(breakouts, p.user_id) !== myRoom), [ordered, breakouts, myRoom]);
  const mainStream = (uid: number): MediaStream | null => {
    if (uid === me.id) return localStream;
    const s = remote[uid]?.streams ?? [];
    return s.find((x) => x.getAudioTracks().length) ?? s[0] ?? null;
  };
  const screenOf = (uid: number): MediaStream | null => {
    if (uid === me.id) return screenStream;
    const s = remote[uid]?.streams ?? [];
    const main = mainStream(uid);
    const other = s.filter((x) => x !== main && x.getVideoTracks().length);
    return other[other.length - 1] ?? null;
  };
  const sharer = here.find((p) => p.sharing && p.user_id !== me.id) ?? here.find((p) => p.sharing);
  const spotlightId = pin ?? sharer?.user_id ?? null;
  const spotlight = view === 'speaker' || spotlightId !== null;

  recData.current = () => ({
    title: meeting?.title || 'Meeting',
    tiles: here.map((p) => ({ key: String(p.user_id), name: p.name, me: p.user_id === me.id, stream: mainStream(p.user_id), screen: screenOf(p.user_id), camOn: p.video && hasLiveVideo(mainStream(p.user_id)), sharing: p.sharing })),
    audio: [...Object.values(remote).flatMap((r) => r.streams), ...(localStream && mic ? [localStream] : [])],
  });
  const renderTile = (p: MeetingParticipant, big?: boolean) => (
    <Tile
      key={p.user_id}
      p={p}
      me={p.user_id === me.id}
      stream={mainStream(p.user_id)}
      screen={screenOf(p.user_id)}
      handRank={hands.indexOf(p.user_id)}
      pinned={pin === p.user_id}
      big={big}
      state={remote[p.user_id]?.state}
      onPin={() => setPin((x) => (x === p.user_id ? null : p.user_id))}
    />
  );

  // ---- screens -----------------------------------------------------------
  if (phase === 'lobby' || phase === 'joining' || phase === 'error') {
    const hasCam = !!localStream?.getVideoTracks().length;
    return (
      <div className="meet-lobby">
        <header className="meet-lobby-head">
          <Link to="/" className="brand-link"><Logo /> <span>MYYCHAT</span></Link>
        </header>
        <main className="lobby-grid">
          <section className="lobby-preview">
            <div className="preview-frame">
              {hasCam && cam ? <VideoEl stream={localStream} muted className="tile-video mirror" /> : (
                <div className="tile-avatar"><Avatar name={me.name} src={me.avatar_url} id={me.id} size={104} /></div>
              )}
              <div className="preview-controls">
                <button type="button" className={`ctl${mic ? '' : ' off'}`} aria-pressed={!mic} aria-label={mic ? 'Mute microphone' : 'Unmute microphone'} onClick={() => setMic(!mic)}><Icon name="mic" /></button>
                <button type="button" className={`ctl${cam && hasCam ? '' : ' off'}`} aria-pressed={!cam} aria-label={cam ? 'Turn camera off' : 'Turn camera on'} onClick={() => hasCam ? setCam(!cam) : void startPreview()}><Icon name="video" /></button>
              </div>
            </div>
            {mediaErr && <p className="hint warn">{mediaErr}</p>}
          </section>
          <section className="lobby-card">
            <p className="eyebrow">Meeting {code}</p>
            <h1>Ready to join?</h1>
            <form onSubmit={join} className="stack">
              <label className="field">
                <span>Your name in the meeting</span>
                <input value={me.name} readOnly aria-describedby="nm-hint" />
                <small id="nm-hint" className="hint">Taken from your profile. <Link to="/settings">Change it in Settings</Link>.</small>
              </label>
              <p className="note"><Icon name="clock" size={16} /> Attendance is recorded: the time you spend in this meeting is logged and visible to the host.</p>
              {err && <p className="form-error" role="alert">{err}</p>}
              <button className="btn btn-primary btn-lg" disabled={phase === 'joining'}>{phase === 'joining' ? 'Joining...' : phase === 'error' ? 'Try again' : 'Join meeting'}</button>
              <Link to="/" className="btn btn-ghost">Back to chats</Link>
            </form>
          </section>
        </main>
      </div>
    );
  }

  if (phase === 'waiting') {
    return (
      <div className="meet-lobby center">
        <div className="lobby-card narrow">
          <Loading label="Waiting for the host to admit you" />
          <h1>Waiting for the host</h1>
          <p className="hint">{meeting?.title ? `"${meeting.title}" ` : ''}uses a waiting room. You will join as soon as the host lets you in.</p>
          <button className="btn" onClick={() => void leave()}>Leave</button>
        </div>
      </div>
    );
  }

  if (phase === 'ended' || phase === 'denied') {
    return (
      <div className="meet-lobby center">
        <div className="lobby-card narrow">
          <h1>{phase === 'denied' ? 'The host declined your request' : 'You left the meeting'}</h1>
          <p className="hint">{phase === 'denied' ? 'You were not admitted to this meeting.' : endReason || 'The meeting is over.'}</p>
          <div className="row">
            <Link to="/" className="btn btn-primary">Back to chats</Link>
            {meeting && meeting.my_role !== null && isMod && <Link to={`/meetings/${code}/attendance`} className="btn">View attendance</Link>}
            {meeting && isMod && <Link to={`/meetings/${code}/summary`} className="btn">AI summary</Link>}
          </div>
        </div>
      </div>
    );
  }

  const stageHere = here.filter((p) => p.on_stage !== false);
  const spotP = spotlightId !== null ? stageHere.find((p) => p.user_id === spotlightId) : view === 'speaker' ? stageHere.find((p) => p.user_id !== me.id) ?? stageHere[0] : undefined;
  const strip = spotP ? stageHere.filter((p) => p.user_id !== spotP.user_id) : stageHere;
  const audienceHere = here.filter((p) => p.on_stage === false);
  const iAmAudience = !onStageNow(parts, me.id);
  const stageCount = parts.filter((p) => p.on_stage !== false).length;
  const n = stageHere.length;
  const capList = Object.entries(caps).filter(([uid]) => here.some((p) => p.user_id === Number(uid))).slice(-3);

  return (
    <div className="meet-room">
      <header className="meet-top">
        <div className="meet-title">
          <strong>{meeting?.title || 'Meeting'}</strong>
          <button className="chip" onClick={copyLink} title="Copy meeting link"><Icon name="link" size={14} /> {code}</button>
          {locked && <span className="chip warn"><Icon name="lock" size={14} /> Locked</span>}
        </div>
        <div className="meet-top-right">
          {recording.on && <span className="chip rec-live" role="status" title={recording.by ? `Recorded by ${recording.by}` : 'This meeting is being recorded'}><i className="rec-dot" /> {myRec ? `REC ${fmtElapsed(now - myRec.since)}` : 'Recording'}</span>}
          {conn !== 'open' && <span className="chip warn">{conn === 'connecting' ? 'Reconnecting...' : 'Offline'}</span>}
          <span className="chip rec" title="Your attendance time is being recorded"><i className="rec-dot" /> Attendance recorded</span>
          <span className="chip mono" aria-label="Elapsed time"><Icon name="clock" size={14} /> {fmtElapsed(now - startedAt)}</span>
          <button className="icon-btn" aria-label={view === 'grid' ? 'Speaker view' : 'Grid view'} title={view === 'grid' ? 'Speaker view' : 'Grid view'} onClick={() => setView(view === 'grid' ? 'speaker' : 'grid')}><Icon name={view === 'grid' ? 'speaker' : 'grid'} /></button>
        </div>
      </header>

      {isMod && waiting.length > 0 && (
        <div className="waiting-banner" role="status">
          <Icon name="users" size={18} />
          <span><b>{waiting[0].name}</b>{waiting.length > 1 ? ` and ${waiting.length - 1} more are` : ' is'} waiting</span>
          <button className="btn btn-sm btn-primary" onClick={() => sockRef.current?.send({ type: 'host.admit', user_id: waiting[0].user_id })}>Admit</button>
          <button className="btn btn-sm" onClick={() => setPanel('people')}>Review</button>
        </div>
      )}

      {breakouts.active && (
        <div className="notice-bar" role="status"><Icon name="rooms" size={18} /> <span>You are in <b>{roomName(myRoom)}</b>. You only see and hear people in this room.</span></div>
      )}
      {recording.on && !isHost && (
        <div className="notice-bar rec" role="status"><i className="rec-dot" /> <span>{recording.by ? `${recording.by} is` : 'The host is'} recording this meeting. If you do not agree, you can leave.</span></div>
      )}
      {shareAsk && (
        <div className="notice-bar" role="alert">
          <Icon name="screen" size={18} /> <span><b>{shareAsk}</b> asked you to share your screen.</span>
          <button className="btn btn-sm btn-primary" onClick={() => { setShareAsk(null); void toggleShare(); }}>Share screen</button>
          <button className="btn btn-sm" onClick={() => setShareAsk(null)}>Not now</button>
        </div>
      )}
      {iAmAudience && (
        <div className="notice-bar" role="status"><Icon name="hand" size={18} /> <span>You are in the audience: you can see, hear, chat and take notes. Raise your hand and the host can bring you on stage.</span></div>
      )}
      {transcriptOn && (
        <div className="notice-bar rec" role="status"><i className="rec-dot" /> <span>A transcript of this meeting is being saved for the host.</span></div>
      )}

      <div className="meet-body">
        <main className={`stage${spotP ? ' stage-spot' : ''}`}>
          {spotP ? (
            <>
              <div className="spot-main">{renderTile(spotP, true)}</div>
              <div className="spot-strip">{strip.map((p) => renderTile(p))}</div>
            </>
          ) : (
            <div className={`grid grid-${Math.min(n, 9)}`}>{stageHere.map((p) => renderTile(p))}</div>
          )}
          {audienceHere.length > 0 && <p className="audience-note" role="status"><Icon name="user" size={14} /> {audienceHere.length} in the audience (listening and watching)</p>}
          {n === 1 && audienceHere.length === 0 && <p className="alone">{breakouts.active && myRoom !== 'main' ? 'No one else is in this room yet.' : 'You are the only one here. Share the link to invite others.'}</p>}
          {live && (captionsOn || transcriptOn) && showCaps && capList.length > 0 && captionsOn && (
            <div className="captions" aria-live="polite" aria-label="Live captions">
              {capList.map(([uid, c]) => <p key={uid} className={c.final ? '' : 'interim'}><b>{Number(uid) === me.id ? 'You' : c.name}:</b> {c.text}</p>)}
            </div>
          )}
        </main>

        {panel && (
          <aside className="side-panel" aria-label={panel}>
            <div className="side-head">
              <div className="tabs" role="tablist">
                <button role="tab" aria-selected={panel === 'people'} className={panel === 'people' ? 'on' : ''} onClick={() => setPanel('people')}>People ({ordered.length})</button>
                <button role="tab" aria-selected={panel === 'chat'} className={panel === 'chat' ? 'on' : ''} onClick={() => setPanel('chat')}>Chat</button>
                <button role="tab" aria-selected={panel === 'notes'} className={panel === 'notes' ? 'on' : ''} onClick={() => setPanel('notes')}>Notes</button>
                <button role="tab" aria-selected={panel === 'board'} className={panel === 'board' ? 'on' : ''} onClick={() => setPanel('board')}>Board</button>
              </div>
              <button className="icon-btn" aria-label="Close panel" onClick={() => setPanel(null)}><Icon name="close" /></button>
            </div>

            {panel === 'people' && (
              <div className="side-scroll">
                {isMod && waiting.length > 0 && (
                  <section className="people-sec">
                    <h3>Waiting room ({waiting.length})</h3>
                    <ul className="plist">
                      {waiting.map((w) => (
                        <li key={w.user_id}>
                          <Avatar name={w.name} id={w.user_id} size={32} />
                          <span className="pname">{w.name}</span>
                          <button className="btn btn-sm btn-primary" onClick={() => sockRef.current?.send({ type: 'host.admit', user_id: w.user_id })}>Admit</button>
                          <button className="btn btn-sm" onClick={() => { sockRef.current?.send({ type: 'host.deny', user_id: w.user_id }); setWaiting((l) => l.filter((x) => x.user_id !== w.user_id)); }}>Deny</button>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
                <section className="people-sec">
                  <h3>Raised hands ({hands.length})</h3>
                  {hands.length === 0 ? <p className="hint">No one has a hand up.</p> : (
                    <ol className="plist hands">
                      {hands.map((uid, i) => {
                        const p = parts.find((x) => x.user_id === uid);
                        if (!p) return null;
                        return (
                          <li key={uid}>
                            <span className="rank">{i + 1}</span>
                            <Avatar name={p.name} src={p.avatar_url} id={uid} size={32} />
                            <span className="pname">{uid === me.id ? 'You' : p.name}</span>
                            {(isMod || uid === me.id) && <button className="btn btn-sm" onClick={() => sockRef.current?.send({ type: 'hand.lower', ...(uid === me.id ? {} : { user_id: uid }) })}>Lower</button>}
                          </li>
                        );
                      })}
                    </ol>
                  )}
                </section>
                <section className="people-sec">
                  <h3>{breakouts.active ? `In ${roomName(myRoom)}` : 'In this meeting'} <small className="stage-count">On stage {stageCount}/{maxStage}</small></h3>
                  <ul className="plist">
                    {here.map((p) => (
                      <li key={p.user_id}>
                        <Avatar name={p.name} src={p.avatar_url} id={p.user_id} size={32} />
                        <span className="pname">{p.name}{p.user_id === me.id ? ' (you)' : ''}
                          {p.role !== 'participant' && <em className="role-chip">{p.role === 'host' ? 'Host' : 'Co-host'}</em>}
                        </span>
                        {p.on_stage === false && <em className="role-chip aud">Audience</em>}
                        {hands.includes(p.user_id) && <Icon name="hand" size={16} className="hand-ico" />}
                        <span className={`mini${p.audio ? '' : ' off'}`} title={p.audio ? 'Mic on' : 'Muted'}><Icon name="mic" size={15} /></span>
                        {isMod && p.user_id !== me.id && p.role !== 'host' && (
                          <span className="pact">
                            {p.role === 'participant' && (p.on_stage === false
                              ? <button className="btn btn-sm" title={stageCount >= maxStage ? 'The stage is full. Move someone to the audience first.' : 'Let them speak and show video'} disabled={stageCount >= maxStage} onClick={() => sockRef.current?.send({ type: 'host.stage', user_id: p.user_id, on: true })}>Bring on stage</button>
                              : <button className="btn btn-sm" title="Turn off their mic and camera and move to the audience" onClick={() => sockRef.current?.send({ type: 'host.stage', user_id: p.user_id, on: false })}>To audience</button>)}
                            <button className={`icon-btn${p.can_share === false ? ' danger' : ''}`} title={p.can_share === false ? 'Allow screen sharing' : 'Block screen sharing'} aria-label={p.can_share === false ? `Allow ${p.name} to share their screen` : `Block ${p.name} from sharing their screen`} onClick={() => sockRef.current?.send({ type: 'host.screen', user_id: p.user_id, allow: p.can_share === false })}><Icon name="screen" size={16} /></button>
                            {p.sharing ? <button className="icon-btn danger" title="Stop their screen share" aria-label={`Stop ${p.name}'s screen share`} onClick={() => sockRef.current?.send({ type: 'host.screen.stop', user_id: p.user_id })}><Icon name="stop" size={16} /></button>
                              : <button className="icon-btn" title="Ask to share screen" aria-label={`Ask ${p.name} to share their screen`} onClick={() => { sockRef.current?.send({ type: 'host.screen.request', user_id: p.user_id }); toast.info(`Asked ${p.name} to share`); }}><Icon name="screenLock" size={16} /></button>}
                            <button className="icon-btn" title="Mute" aria-label={`Mute ${p.name}`} disabled={!p.audio} onClick={() => sockRef.current?.send({ type: 'host.mute', user_id: p.user_id })}><Icon name="mic" size={16} /></button>
                            {isHost && <button className="icon-btn" title={p.role === 'cohost' ? 'Remove co-host' : 'Make co-host'} aria-label={p.role === 'cohost' ? `Remove co-host ${p.name}` : `Make ${p.name} co-host`} onClick={() => sockRef.current?.send({ type: 'host.role', user_id: p.user_id, role: p.role === 'cohost' ? 'participant' : 'cohost' })}><Icon name="user" size={16} filled={p.role === 'cohost'} /></button>}
                            <button className="icon-btn danger" title="Remove from meeting" aria-label={`Remove ${p.name}`} onClick={() => sockRef.current?.send({ type: 'host.remove', user_id: p.user_id })}><Icon name="ban" size={16} /></button>
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
                {elsewhere.length > 0 && (
                  <section className="people-sec">
                    <h3>In other rooms ({elsewhere.length})</h3>
                    <ul className="plist">
                      {elsewhere.map((p) => (
                        <li key={p.user_id}>
                          <Avatar name={p.name} src={p.avatar_url} id={p.user_id} size={32} />
                          <span className="pname">{p.name}</span>
                          <span className="room-tag">{roomName(roomOf(breakouts, p.user_id))}</span>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
                {isMod && (
                  <section className="people-sec">
                    <h3>Host controls</h3>
                    <div className="row wrap">
                      <button className="btn btn-sm" onClick={() => sockRef.current?.send({ type: 'host.lock', locked: !locked })}><Icon name="lock" size={16} /> {locked ? 'Unlock meeting' : 'Lock meeting'}</button>
                      {isHost && <button className={`btn btn-sm${myRec ? ' btn-danger' : ''}`} onClick={() => (myRec ? void finishRecording() : void startRecording())}><Icon name="record" size={16} /> {myRec ? `Stop recording (${fmtElapsed(now - myRec.since)})` : 'Record meeting'}</button>}
                      <button className="btn btn-sm" onClick={() => setShowRooms(true)}><Icon name="rooms" size={16} /> {breakouts.active ? 'Manage rooms' : 'Breakout rooms'}</button>
                      <Link className="btn btn-sm" to={`/meetings/${code}/attendance`} target="_blank">Attendance</Link>
                      <Link className="btn btn-sm" to={`/meetings/${code}/summary`} target="_blank">AI summary</Link>
                    </div>
                    <label className="check-row">
                      <input type="checkbox" checked={transcriptOn} onChange={(e) => sockRef.current?.send({ type: 'host.transcript', on: e.target.checked })} />
                      <span>Save a transcript for the AI summary<small className="hint">Everyone is told. Needs Chrome, Edge or Safari on each person's device; the meeting text is not end-to-end encrypted.</small></span>
                    </label>
                  </section>
                )}
              </div>
            )}

            {panel === 'chat' && (
              <div className="side-chat">
                <div className="side-scroll chat-log" aria-live="polite">
                  {chat.length === 0 && <p className="hint">Messages here are visible to everyone in the meeting and are not end-to-end encrypted.</p>}
                  {chat.map((c) => (
                    <div key={c.id} className={`mchat${c.user_id === me.id ? ' mine' : ''}`}>
                      <div className="mchat-meta"><b>{c.user_id === me.id ? 'You' : c.name}</b> <time>{fmtTime(c.at)}</time></div>
                      <RichText text={c.text} meId={me.id} people={parts.map((x) => ({ id: x.user_id, name: x.name }))} />
                    </div>
                  ))}
                  <div ref={chatEnd} />
                </div>
                <form className="chat-form" onSubmit={sendChat}>
                  <MentionBox as="input" value={chatText} onChange={setChatText} candidates={parts.filter((x) => x.user_id !== me.id).map((x) => ({ id: x.user_id, name: x.name }))} placeholder="Message everyone" aria-label="Message everyone" maxLength={2000} />
                  <button className="icon-btn primary" aria-label="Send" disabled={!chatText.trim()}><Icon name="send" /></button>
                </form>
              </div>
            )}

            {panel === 'notes' && (
              <MeetNotes
                notes={notes}
                locked={notesLocked}
                meId={me.id}
                isMod={isMod}
                onAdd={(text) => sockRef.current?.send({ type: 'notes.add', text })}
                onEdit={(id, text) => sockRef.current?.send({ type: 'notes.edit', id, text })}
                onDelete={(id) => sockRef.current?.send({ type: 'notes.delete', id })}
                onLock={(locked) => sockRef.current?.send({ type: 'host.notes_lock', locked })}
                onDownload={() => saveBlob(new Blob([notesToText(meeting?.title ?? '', code, notes)], { type: 'text/plain' }), `notes-${code}.txt`)}
                onSaveMine={() => {
                  void myNotes
                    .create({ title: `${meeting?.title || 'Meeting'} notes`, body: notesToText(meeting?.title ?? '', code, notes) })
                    .then((n) => (n ? toast.success('Saved to your private notes (encrypted)') : toast.error('Could not save the notes')));
                }}
              />
            )}

            {panel === 'board' && (
              <div className="side-board">
                {!canDraw && <p className="hint pad">Only the host and co-hosts can draw on the shared board.</p>}
                <Whiteboard userId={me.id} shared={wb} canEditShared={canDraw} onShared={onShared} title="Meeting whiteboard" onBack={() => setPanel('people')} />
              </div>
            )}
          </aside>
        )}
      </div>

      <footer className="meet-bar">
        <div className="bar-group">
          <button type="button" disabled={iAmAudience} className={`ctl${mic ? '' : ' off'}`} aria-pressed={!mic} aria-label={mic ? 'Mute microphone' : 'Unmute microphone'} title={mic ? 'Mute' : 'Unmute'} onClick={toggleMic}><Icon name="mic" /></button>
          <button type="button" disabled={iAmAudience} className={`ctl${cam ? '' : ' off'}`} aria-pressed={!cam} aria-label={cam ? 'Turn camera off' : 'Turn camera on'} title={cam ? 'Camera off' : 'Camera on'} onClick={() => void toggleCam()}><Icon name="video" /></button>
          <button type="button" disabled={iAmAudience} className={`ctl${sharing ? ' on' : ''}`} aria-pressed={sharing} aria-label={sharing ? 'Stop sharing' : 'Share screen'} title={sharing ? 'Stop sharing' : 'Share screen'} onClick={() => void toggleShare()}><Icon name="screen" /></button>
          <button type="button" className={`ctl${captionsOn ? ' on' : ''}`} aria-pressed={captionsOn} aria-label={captionsOn ? 'Turn live captions off' : 'Turn live captions on'} title={captionsOn ? 'Captions off' : 'Live captions'} onClick={() => { if (!speechSupported()) toast.info('Your browser cannot create captions from your voice, but you will still see everyone else\'s.'); sockRef.current?.send({ type: 'captions.set', on: !captionsOn }); setShowCaps(true); }}><Icon name="cc" /></button>
          <button type="button" className={`ctl${myHand ? ' on' : ''}`} aria-pressed={myHand} aria-label={myHand ? 'Lower hand' : 'Raise hand'} title={myHand ? 'Lower hand' : 'Raise hand'} onClick={toggleHand}><Icon name="hand" /></button>
        </div>
        <div className="bar-group">
          <button type="button" className={`ctl${panel === 'people' ? ' on' : ''}`} aria-label="People" title="People" onClick={() => setPanel(panel === 'people' ? null : 'people')}>
            <Icon name="users" />{(hands.length > 0 || (isMod && waiting.length > 0)) && <i className="badge">{hands.length + (isMod ? waiting.length : 0)}</i>}
          </button>
          <button type="button" className={`ctl${panel === 'notes' ? ' on' : ''}`} aria-label="Shared notes" title="Shared notes" onClick={() => setPanel(panel === 'notes' ? null : 'notes')}>
            <Icon name="note" />{notesNew > 0 && <i className="badge">{notesNew}</i>}
          </button>
          <button type="button" className={`ctl${panel === 'chat' ? ' on' : ''}`} aria-label="Chat" title="Chat" onClick={() => setPanel(panel === 'chat' ? null : 'chat')}>
            <Icon name="chat" />{unread > 0 && <i className="badge">{unread}</i>}
          </button>
          <button type="button" className={`ctl${panel === 'board' ? ' on' : ''}`} aria-label="Whiteboard" title="Whiteboard" onClick={() => setPanel(panel === 'board' ? null : 'board')}><Icon name="board" /></button>
        </div>
        <div className="bar-group">
          <button type="button" className="ctl leave" aria-label="Leave meeting" title="Leave" onClick={() => void leave()}><Icon name="hangup" size={22} filled /><span>Leave</span></button>
          {isHost && <button type="button" className="ctl end" title="End for everyone" onClick={() => setConfirmEnd(true)}><Icon name="stop" /><span>End for all</span></button>}
        </div>
      </footer>

      {showRooms && isMod && (
        <BreakoutDialog
          parts={ordered}
          meId={me.id}
          state={breakouts}
          onStart={(rooms, assign) => sockRef.current?.send({ type: 'host.breakout.start', rooms, ...(assign ? { assign } : {}) })}
          onMove={(uid, room) => sockRef.current?.send({ type: 'host.breakout.move', user_id: uid, room })}
          onEnd={() => sockRef.current?.send({ type: 'host.breakout.end' })}
          onClose={() => setShowRooms(false)}
        />
      )}

      {confirmEnd && (
        <ConfirmDialog
          title="End meeting for everyone?"
          body="All participants will be disconnected and attendance will be finalised."
          confirmLabel="End for all"
          danger
          onConfirm={async () => {
            await finishRecording();
            sockRef.current?.send({ type: 'host.end' });
            setEndReason('You ended the meeting for everyone.');
            setPhase('ended');
            cleanupAll();
          }}
          onClose={() => setConfirmEnd(false)}
        />
      )}
    </div>
  );
}
