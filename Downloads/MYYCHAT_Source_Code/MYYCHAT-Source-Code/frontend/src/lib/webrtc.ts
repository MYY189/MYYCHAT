import type { IceServer } from '../api/types';

export interface LocalTrack {
  key: 'mic' | 'cam' | 'screen';
  track: MediaStreamTrack;
  stream: MediaStream;
}

export interface PeerLinkOptions {
  polite: boolean;
  iceServers: IceServer[];
  send: (kind: 'offer' | 'answer' | 'ice', data: Record<string, unknown>) => void;
  initialTracks: () => LocalTrack[];
  onStreams: (streams: MediaStream[]) => void;
  onState: (state: RTCPeerConnectionState) => void;
}

/**
 * One RTCPeerConnection using the "perfect negotiation" pattern so that either
 * side can renegotiate (screen share) without glare. The impolite side adds its
 * tracks immediately (which triggers the first offer); the polite side adds its
 * tracks after it applied the first remote offer.
 */
export class PeerLink {
  pc: RTCPeerConnection;
  private makingOffer = false;
  private ignoreOffer = false;
  private pendingIce: RTCIceCandidateInit[] = [];
  private senders = new Map<string, RTCRtpSender>();
  private streams: MediaStream[] = [];
  private tracksAdded = false;
  private closed = false;

  constructor(private o: PeerLinkOptions) {
    this.pc = new RTCPeerConnection({ iceServers: o.iceServers as RTCIceServer[] });
    this.pc.onicecandidate = (e) => {
      if (e.candidate) o.send('ice', { candidate: e.candidate.toJSON() });
    };
    this.pc.ontrack = (e) => {
      const stream = e.streams[0] ?? new MediaStream([e.track]);
      if (!this.streams.includes(stream)) this.streams = [...this.streams, stream];
      const refresh = () => o.onStreams([...this.streams]);
      e.track.onunmute = refresh;
      e.track.onmute = refresh;
      e.track.onended = refresh;
      refresh();
    };
    this.pc.onconnectionstatechange = () => o.onState(this.pc.connectionState);
    this.pc.onnegotiationneeded = async () => {
      try {
        this.makingOffer = true;
        await this.pc.setLocalDescription();
        const d = this.pc.localDescription;
        if (d) o.send('offer', { sdp: d.sdp, type: d.type });
      } catch {
        /* negotiation retried on next change */
      } finally {
        this.makingOffer = false;
      }
    };
    if (!o.polite) this.addInitial();
  }

  private addInitial() {
    if (this.tracksAdded) return;
    this.tracksAdded = true;
    const tracks = this.o.initialTracks();
    for (const t of tracks) this.addLocal(t);
    // Make sure the offer asks for media even when this side has no devices.
    if (!this.o.polite && !tracks.some((t) => t.track.kind === 'audio')) this.pc.addTransceiver('audio', { direction: 'recvonly' });
    if (!this.o.polite && !tracks.some((t) => t.track.kind === 'video')) this.pc.addTransceiver('video', { direction: 'recvonly' });
  }

  addLocal(t: LocalTrack) {
    if (this.closed) return;
    this.removeLocal(t.key);
    this.senders.set(t.key, this.pc.addTrack(t.track, t.stream));
  }
  removeLocal(key: string) {
    const s = this.senders.get(key);
    if (s && this.pc.signalingState !== 'closed') {
      try {
        this.pc.removeTrack(s);
      } catch {
        /* ignore */
      }
    }
    this.senders.delete(key);
  }
  replaceLocal(key: 'mic' | 'cam', track: MediaStreamTrack | null) {
    const s = this.senders.get(key);
    if (s) void s.replaceTrack(track);
  }

  async handleSignal(kind: 'offer' | 'answer' | 'ice', data: Record<string, unknown>) {
    if (this.closed) return;
    const pc = this.pc;
    try {
      if (kind === 'ice') {
        const cand = data.candidate as RTCIceCandidateInit | null | undefined;
        if (!cand) return;
        if (!pc.remoteDescription) this.pendingIce.push(cand);
        else {
          try {
            await pc.addIceCandidate(cand);
          } catch {
            if (!this.ignoreOffer) throw new Error('ice');
          }
        }
        return;
      }
      const desc = { type: kind, sdp: String(data.sdp ?? '') } as RTCSessionDescriptionInit;
      const collision = kind === 'offer' && (this.makingOffer || pc.signalingState !== 'stable');
      this.ignoreOffer = !this.o.polite && collision;
      if (this.ignoreOffer) return;
      await pc.setRemoteDescription(desc);
      for (const c of this.pendingIce.splice(0)) {
        try {
          await pc.addIceCandidate(c);
        } catch {
          /* ignore stale candidates */
        }
      }
      if (kind === 'offer') {
        if (this.o.polite) this.addInitial();
        await pc.setLocalDescription();
        const d = pc.localDescription;
        if (d) this.o.send('answer', { sdp: d.sdp, type: d.type });
      }
    } catch {
      /* swallow signaling errors; connection state surfaces problems */
    }
  }

  close() {
    this.closed = true;
    this.pc.onicecandidate = null;
    this.pc.ontrack = null;
    this.pc.onnegotiationneeded = null;
    this.pc.onconnectionstatechange = null;
    try {
      this.pc.close();
    } catch {
      /* ignore */
    }
  }
}

export interface Devices {
  mics: MediaDeviceInfo[];
  cams: MediaDeviceInfo[];
}
export async function listDevices(): Promise<Devices> {
  try {
    const all = await navigator.mediaDevices.enumerateDevices();
    return { mics: all.filter((d) => d.kind === 'audioinput'), cams: all.filter((d) => d.kind === 'videoinput') };
  } catch {
    return { mics: [], cams: [] };
  }
}

/** Acquire mic (+ optionally camera), degrading gracefully when a device is missing. */
export async function getUserMediaSafe(video: boolean, camId?: string, micId?: string): Promise<MediaStream> {
  const audio: MediaTrackConstraints | boolean = micId ? { deviceId: { exact: micId } } : true;
  const vid: MediaTrackConstraints | boolean = video ? (camId ? { deviceId: { exact: camId } } : true) : false;
  try {
    return await navigator.mediaDevices.getUserMedia({ audio, video: vid });
  } catch (e) {
    if (video) {
      try {
        return await navigator.mediaDevices.getUserMedia({ audio, video: false });
      } catch {
        /* fall through */
      }
    }
    throw e;
  }
}

export function stopStream(s: MediaStream | null | undefined) {
  s?.getTracks().forEach((t) => t.stop());
}

export function connectionLabel(s: RTCPeerConnectionState | 'new'): string {
  switch (s) {
    case 'connected': return 'Connected';
    case 'connecting': return 'Connecting';
    case 'disconnected': return 'Connection unstable';
    case 'failed': return 'Connection failed';
    case 'closed': return 'Closed';
    default: return 'Setting up';
  }
}
