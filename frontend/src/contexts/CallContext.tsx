import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Stroke, WbAction } from '../api/types';
import type { ServerFrame } from '../ws/types';
import { iceApi, meetApi } from '../api/endpoints';
import { useAuth } from './AuthContext';
import { useRealtime } from './RealtimeContext';
import { useToast } from './ToastContext';
import { PeerLink, getUserMediaSafe, stopStream, listDevices, type Devices, type LocalTrack } from '../lib/webrtc';
import { applyWb } from '../components/Whiteboard';
import { uuid } from '../lib/util';

export type CallPhase = 'idle' | 'outgoing' | 'incoming' | 'connecting' | 'active';
export interface CallState {
  phase: CallPhase;
  callId: string;
  peerId: number;
  peerName: string;
  video: boolean;
  startedAt: number | null;
}
interface RemoteMedia {
  audio: boolean;
  video: boolean;
  screen: boolean;
}
export interface GroupInvite { callId: string; fromId: number; fromName: string; code: string; title: string }
interface CallApi {
  call: CallState;
  groupInvite: GroupInvite | null;
  dismissGroupInvite: () => void;
  /** Turns the current 1:1 call into a meeting and invites one more person. Resolves to the meeting code, or null. */
  addToCall: (userId: number, name: string) => Promise<string | null>;
  localStream: MediaStream | null;
  screenStream: MediaStream | null;
  remoteStreams: MediaStream[];
  remoteMedia: RemoteMedia;
  micOn: boolean;
  camOn: boolean;
  hasCam: boolean;
  devices: Devices;
  strokes: Stroke[];
  start: (peerId: number, peerName: string, video: boolean) => Promise<void>;
  accept: () => Promise<void>;
  reject: () => void;
  hangup: () => void;
  toggleMic: () => void;
  toggleCam: () => Promise<void>;
  toggleScreen: () => Promise<void>;
  switchDevice: (kind: 'mic' | 'cam', deviceId: string) => Promise<void>;
  refreshDevices: () => Promise<void>;
  whiteboard: (action: WbAction, stroke?: Stroke, id?: string) => void;
}

const IDLE: CallState = { phase: 'idle', callId: '', peerId: 0, peerName: '', video: false, startedAt: null };
const RING_MS = 30000;
const Ctx = createContext<CallApi | null>(null);

export function CallProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const rt = useRealtime();
  const toast = useToast();
  const meId = user?.id ?? 0;

  const [call, setCall] = useState<CallState>(IDLE);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [screenStream, setScreenStream] = useState<MediaStream | null>(null);
  const [remoteStreams, setRemoteStreams] = useState<MediaStream[]>([]);
  const [remoteMedia, setRemoteMedia] = useState<RemoteMedia>({ audio: true, video: false, screen: false });
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(false);
  const [hasCam, setHasCam] = useState(false);
  const [devices, setDevices] = useState<Devices>({ mics: [], cams: [] });
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [groupInvite, setGroupInvite] = useState<GroupInvite | null>(null);
  const groupTimer = useRef<number | null>(null);

  const callRef = useRef(call);
  callRef.current = call;
  const linkRef = useRef<PeerLink | null>(null);
  const localRef = useRef<MediaStream | null>(null);
  const screenRef = useRef<MediaStream | null>(null);
  const iceRef = useRef<Awaited<ReturnType<typeof iceApi.get>>>([]);
  const timer = useRef<number | null>(null);
  const pendingOffer = useRef<{ sdp: string } | null>(null);
  const rtRef = useRef(rt);
  rtRef.current = rt;

  const clearTimer = () => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = null;
  };

  const sendTo = useCallback(
    (f: Record<string, unknown>) => {
      const c = callRef.current;
      return rtRef.current.sendFrame({ ...f, to_user_id: c.peerId, call_id: c.callId } as never);
    },
    [],
  );

  const teardown = useCallback(() => {
    clearTimer();
    linkRef.current?.close();
    linkRef.current = null;
    stopStream(localRef.current);
    stopStream(screenRef.current);
    localRef.current = null;
    screenRef.current = null;
    pendingOffer.current = null;
    setLocalStream(null);
    setScreenStream(null);
    setRemoteStreams([]);
    setRemoteMedia({ audio: true, video: false, screen: false });
    setStrokes([]);
    setCall(IDLE);
  }, []);

  const postCallMessage = useCallback(
    async (peerId: number, kind: 'missed' | 'ended' | 'declined', video: boolean, duration?: number) => {
      try {
        const conv = rtRef.current.directWith(peerId) ?? (await rtRef.current.openDirect(peerId));
        await rtRef.current.send(conv.id, { payload: { call: { kind, video, duration } }, msgType: 'call' });
      } catch {
        /* the call log message is best effort */
      }
    },
    [],
  );

  const localTracks = useCallback((): LocalTrack[] => {
    const out: LocalTrack[] = [];
    const s = localRef.current;
    if (s) {
      const a = s.getAudioTracks()[0];
      const v = s.getVideoTracks()[0];
      if (a) out.push({ key: 'mic', track: a, stream: s });
      if (v) out.push({ key: 'cam', track: v, stream: s });
    }
    const sc = screenRef.current;
    if (sc?.getVideoTracks()[0]) out.push({ key: 'screen', track: sc.getVideoTracks()[0], stream: sc });
    return out;
  }, []);

  const createLink = useCallback(
    (polite: boolean) => {
      linkRef.current?.close();
      linkRef.current = new PeerLink({
        polite,
        iceServers: iceRef.current,
        initialTracks: localTracks,
        send: (kind, data) => {
          if (kind === 'ice') sendTo({ type: 'call.ice', candidate: data.candidate ?? null });
          else sendTo({ type: kind === 'offer' ? 'call.offer' : 'call.answer', sdp: data.sdp });
        },
        onStreams: (s) => setRemoteStreams(s),
        onState: (st) => {
          if (st === 'connected') {
            setCall((c) => (c.phase === 'connecting' ? { ...c, phase: 'active', startedAt: Date.now() } : c));
          } else if (st === 'failed') {
            toast.error(new Error('The call connection failed.'));
            hangupRef.current();
          }
        },
      });
    },
    [localTracks, sendTo, toast],
  );

  const getMedia = useCallback(async (video: boolean) => {
    const s = await getUserMediaSafe(video);
    localRef.current = s;
    setLocalStream(s);
    setMicOn(s.getAudioTracks().length > 0);
    setHasCam(s.getVideoTracks().length > 0);
    setCamOn(s.getVideoTracks().length > 0);
    void listDevices().then(setDevices);
    return s;
  }, []);

  const hangup = useCallback(() => {
    const c = callRef.current;
    if (c.phase === 'idle') return;
    sendTo({ type: 'call.end' });
    if (c.phase === 'outgoing') void postCallMessage(c.peerId, 'missed', c.video);
    else if (c.phase === 'active' && c.startedAt) void postCallMessage(c.peerId, 'ended', c.video, Math.round((Date.now() - c.startedAt) / 1000));
    teardown();
  }, [postCallMessage, sendTo, teardown]);
  const hangupRef = useRef(hangup);
  hangupRef.current = hangup;

  const ringTimeout = useCallback(() => {
    clearTimer();
    timer.current = window.setTimeout(() => {
      const c = callRef.current;
      if (c.phase === 'outgoing') {
        sendTo({ type: 'call.end' });
        toast.info(`${c.peerName} didn't answer.`);
        void postCallMessage(c.peerId, 'missed', c.video);
        teardown();
      } else if (c.phase === 'incoming') {
        teardown();
      }
    }, RING_MS);
  }, [postCallMessage, sendTo, teardown, toast]);

  const start = useCallback(
    async (peerId: number, peerName: string, video: boolean) => {
      if (callRef.current.phase !== 'idle') {
        toast.info('You are already in a call.');
        return;
      }
      if (!navigator.mediaDevices?.getUserMedia) {
        toast.error(new Error('This browser cannot access a microphone or camera.'));
        return;
      }
      if (rtRef.current.presence[peerId]?.online === false) {
        toast.info(`${peerName} is offline right now. Try again when they're back online, or send a message.`);
        return;
      }
      try {
        const callId = uuid();
        callRef.current = { phase: 'outgoing', callId, peerId, peerName, video, startedAt: null };
        setCall(callRef.current);
        iceRef.current = await iceApi.get().catch(() => [{ urls: 'stun:stun.l.google.com:19302' }]);
        await getMedia(video);
        const ok = rtRef.current.sendFrame({ type: 'call.invite', to_user_id: peerId, call_id: callId, video });
        if (!ok) throw new Error("You're offline. Reconnecting; try again in a moment.");
        ringTimeout();
      } catch (e) {
        toast.error(e);
        teardown();
      }
    },
    [getMedia, ringTimeout, teardown, toast],
  );

  const accept = useCallback(async () => {
    const c = callRef.current;
    if (c.phase !== 'incoming') return;
    clearTimer();
    try {
      iceRef.current = await iceApi.get().catch(() => [{ urls: 'stun:stun.l.google.com:19302' }]);
      await getMedia(c.video);
      setCall((x) => ({ ...x, phase: 'connecting' }));
      callRef.current = { ...c, phase: 'connecting' };
      createLink(true);
      sendTo({ type: 'call.accept' });
      if (pendingOffer.current) {
        const o = pendingOffer.current;
        pendingOffer.current = null;
        void linkRef.current?.handleSignal('offer', { sdp: o.sdp });
      }
    } catch (e) {
      toast.error(e);
      sendTo({ type: 'call.reject' });
      teardown();
    }
  }, [createLink, getMedia, sendTo, teardown, toast]);

  const reject = useCallback(() => {
    if (callRef.current.phase !== 'incoming') return;
    sendTo({ type: 'call.reject' });
    teardown();
  }, [sendTo, teardown]);

  /* ---------- incoming frames ---------- */
  useEffect(() => {
    return rt.subscribe((f: ServerFrame) => {
      if (!f.type.startsWith('call.')) return;
      const c = callRef.current;
      if (f.type === 'call.invite') {
        if (c.phase !== 'idle') {
          rtRef.current.sendFrame({ type: 'call.reject', to_user_id: f.from_user_id ?? 0, call_id: f.call_id });
          return;
        }
        const next: CallState = { phase: 'incoming', callId: f.call_id, peerId: f.from_user_id ?? 0, peerName: f.from_name || 'Someone', video: f.video, startedAt: null };
        callRef.current = next;
        setCall(next);
        ringTimeout();
        if (document.hidden && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          try {
            new Notification(`${next.peerName} is calling`, { body: f.video ? 'Video call' : 'Voice call', tag: 'call' });
          } catch {
            /* ignore */
          }
        }
        return;
      }
      if (f.type === 'call.group') {
        const inv: GroupInvite = { callId: f.call_id, fromId: f.from_user_id ?? 0, fromName: f.from_name || 'Someone', code: f.code, title: f.title };
        setGroupInvite(inv);
        if (groupTimer.current) window.clearTimeout(groupTimer.current);
        groupTimer.current = window.setTimeout(() => setGroupInvite(null), RING_MS);
        return;
      }
      if (f.type === 'call.unavailable') {
        if (f.group) {
          toast.info(f.reason === 'blocked' ? 'That person cannot be added to the call.' : 'That person is offline, so they were not invited.');
          return;
        }
        if (c.phase === 'outgoing' && c.callId === f.call_id) {
          toast.info(f.reason === 'blocked' ? `${c.peerName} isn't available right now.` : `${c.peerName} is offline right now.`);
          void postCallMessage(c.peerId, 'missed', c.video);
          teardown();
        }
        return;
      }
      if (!('call_id' in f) || f.call_id !== c.callId || c.phase === 'idle') return;
      switch (f.type) {
        case 'call.accept':
          if (c.phase === 'outgoing') {
            clearTimer();
            setCall((x) => ({ ...x, phase: 'connecting' }));
            callRef.current = { ...c, phase: 'connecting' };
            createLink(false);
          }
          break;
        case 'call.reject':
          toast.info(`${c.peerName} declined the call.`);
          void postCallMessage(c.peerId, 'declined', c.video);
          teardown();
          break;
        case 'call.end':
          if (c.phase === 'incoming') void postCallMessage(c.peerId, 'missed', c.video);
          else toast.info('Call ended.');
          teardown();
          break;
        case 'call.offer':
          if (linkRef.current) void linkRef.current.handleSignal('offer', { sdp: f.sdp });
          else pendingOffer.current = { sdp: f.sdp };
          break;
        case 'call.answer':
          void linkRef.current?.handleSignal('answer', { sdp: f.sdp });
          break;
        case 'call.ice':
          void linkRef.current?.handleSignal('ice', { candidate: f.candidate });
          break;
        case 'call.media':
          setRemoteMedia({ audio: f.audio, video: f.video, screen: f.screen });
          break;
        case 'call.whiteboard':
          setStrokes((s) => applyWb(s, f.action, f.stroke, f.id));
          break;
        default:
          break;
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rt.subscribe]);

  useEffect(() => () => teardown(), [teardown]);

  /* ---------- controls ---------- */
  const announce = useCallback(
    (over: Partial<RemoteMedia> = {}) => {
      const a = localRef.current?.getAudioTracks()[0];
      const v = localRef.current?.getVideoTracks()[0];
      sendTo({ type: 'call.media', audio: !!a?.enabled, video: !!v?.enabled, screen: !!screenRef.current, ...over });
    },
    [sendTo],
  );

  const toggleMic = useCallback(() => {
    const a = localRef.current?.getAudioTracks()[0];
    if (!a) return;
    a.enabled = !a.enabled;
    setMicOn(a.enabled);
    announce();
  }, [announce]);

  const toggleCam = useCallback(async () => {
    const v = localRef.current?.getVideoTracks()[0];
    if (v) {
      v.enabled = !v.enabled;
      setCamOn(v.enabled);
      announce();
      return;
    }
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: true });
      const track = s.getVideoTracks()[0];
      localRef.current?.addTrack(track);
      setLocalStream(new MediaStream(localRef.current?.getTracks() ?? [track]));
      linkRef.current?.addLocal({ key: 'cam', track, stream: localRef.current ?? s });
      setHasCam(true);
      setCamOn(true);
      announce({ video: true });
    } catch (e) {
      toast.error(new Error('Could not open the camera. Check browser permissions.'));
      void e;
    }
  }, [announce, toast]);

  const stopScreen = useCallback(() => {
    if (!screenRef.current) return;
    stopStream(screenRef.current);
    screenRef.current = null;
    setScreenStream(null);
    linkRef.current?.removeLocal('screen');
    announce({ screen: false });
  }, [announce]);

  const toggleScreen = useCallback(async () => {
    if (screenRef.current) return stopScreen();
    if (!navigator.mediaDevices?.getDisplayMedia) {
      toast.error(new Error('Screen sharing is not supported in this browser.'));
      return;
    }
    try {
      const s = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      screenRef.current = s;
      setScreenStream(s);
      const track = s.getVideoTracks()[0];
      track.addEventListener('ended', () => {
        if (screenRef.current === s) stopScreen();
      });
      linkRef.current?.addLocal({ key: 'screen', track, stream: s });
      announce({ screen: true });
    } catch (e) {
      if ((e as DOMException)?.name !== 'NotAllowedError') toast.error(new Error('Could not start screen sharing.'));
    }
  }, [announce, stopScreen, toast]);

  const switchDevice = useCallback(
    async (kind: 'mic' | 'cam', deviceId: string) => {
      try {
        const s = await navigator.mediaDevices.getUserMedia(kind === 'mic' ? { audio: { deviceId: { exact: deviceId } } } : { video: { deviceId: { exact: deviceId } } });
        const track = kind === 'mic' ? s.getAudioTracks()[0] : s.getVideoTracks()[0];
        const cur = localRef.current;
        const old = kind === 'mic' ? cur?.getAudioTracks()[0] : cur?.getVideoTracks()[0];
        track.enabled = old ? old.enabled : true;
        if (old) {
          cur?.removeTrack(old);
          old.stop();
        }
        cur?.addTrack(track);
        linkRef.current?.replaceLocal(kind === 'mic' ? 'mic' : 'cam', track);
        setLocalStream(new MediaStream(cur?.getTracks() ?? [track]));
      } catch {
        toast.error(new Error('Could not switch to that device.'));
      }
    },
    [toast],
  );

  const refreshDevices = useCallback(async () => setDevices(await listDevices()), []);

  const whiteboard = useCallback(
    (action: WbAction, stroke?: Stroke, id?: string) => {
      setStrokes((s) => applyWb(s, action, stroke, id));
      sendTo({ type: 'call.whiteboard', action, stroke, id });
    },
    [sendTo],
  );

  const dismissGroupInvite = useCallback(() => {
    if (groupTimer.current) window.clearTimeout(groupTimer.current);
    setGroupInvite(null);
  }, []);

  const addToCall = useCallback(
    async (userId: number, name: string): Promise<string | null> => {
      const c = callRef.current;
      if (c.phase !== 'active') return null;
      if (rtRef.current.presence[userId]?.online === false) {
        toast.info(`${name} is offline, so they can't be added right now.`);
        return null;
      }
      try {
        const title = `${c.peerName}, ${name} and you`;
        const m = await meetApi.create({ title, settings: { waiting_room: false } });
        const ok1 = rtRef.current.sendFrame({ type: 'call.group', to_user_id: c.peerId, call_id: uuid(), code: m.code, title });
        const ok2 = rtRef.current.sendFrame({ type: 'call.group', to_user_id: userId, call_id: uuid(), code: m.code, title });
        if (!ok1 || !ok2) throw new Error("You're offline. Reconnecting; try again in a moment.");
        sendTo({ type: 'call.end' });
        teardown();
        return m.code;
      } catch (e) {
        toast.error(e);
        return null;
      }
    },
    [sendTo, teardown, toast],
  );

  const value = useMemo<CallApi>(
    () => ({
      call, groupInvite, dismissGroupInvite, addToCall, localStream, screenStream, remoteStreams, remoteMedia, micOn, camOn, hasCam, devices, strokes,
      start, accept, reject, hangup, toggleMic, toggleCam, toggleScreen, switchDevice, refreshDevices, whiteboard,
    }),
    [call, groupInvite, dismissGroupInvite, addToCall, localStream, screenStream, remoteStreams, remoteMedia, micOn, camOn, hasCam, devices, strokes, start, accept, reject, hangup, toggleMic, toggleCam, toggleScreen, switchDevice, refreshDevices, whiteboard],
  );
  void meId;
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useCall(): CallApi {
  const c = useContext(Ctx);
  if (!c) throw new Error('CallProvider missing');
  return c;
}
