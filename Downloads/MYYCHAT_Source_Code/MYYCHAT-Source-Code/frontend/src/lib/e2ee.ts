// Session-level E2EE state: own identity, peer public key cache, group key cache.
import {
  boxDecrypt, boxEncrypt, secretDecrypt, secretEncrypt, unwrapGroupKey, unb64,
  type KeyPair, type Sealed,
} from './crypto';
import { keysApi } from '../api/endpoints';
import type { Conversation, Message } from '../api/types';

export interface Payload {
  text?: string;
  attachment?: { key: string; nonce: string; name: string; mime: string; size: number };
  call?: { kind: 'missed' | 'ended' | 'declined'; video: boolean; duration?: number };
  duration?: number; // voice note seconds
  waveform?: number[]; // voice note bars, 0-100
  w?: number; // photo / video pixel size
  h?: number;
  videoDuration?: number; // seconds
  forwarded?: boolean;
  location?: { lat: number; lng: number; label?: string; accuracy?: number; live?: { until: number; stopped?: boolean; updatedAt: number; duration?: number } };
  contact?: { name: string; phone?: string; email?: string; user_id?: number };
  gif?: { url: string; w: number; h: number; title?: string };
  poll?: { question: string; options: string[] };
}

let identity: KeyPair | null = null;
const peerKeys = new Map<number, Promise<Uint8Array>>();
const groupKeys = new Map<string, Uint8Array>();

export function setIdentity(kp: KeyPair | null) {
  identity = kp;
  if (!kp) clearCaches();
}
export function getIdentity(): KeyPair | null {
  return identity;
}
export function clearCaches() {
  peerKeys.clear();
  groupKeys.clear();
}

export function getPeerPublic(userId: number, force = false): Promise<Uint8Array> {
  if (force) peerKeys.delete(userId);
  let p = peerKeys.get(userId);
  if (!p) {
    p = keysApi
      .user(userId)
      .then((r) => unb64(r.public_key))
      .catch((e: unknown) => {
        if (e instanceof Error && 'status' in e && (e as { status: number }).status === 404) {
          throw new Error("This person hasn't set up encryption yet, so they can't receive private messages.");
        }
        throw e;
      });
    p.catch(() => peerKeys.delete(userId));
    peerKeys.set(userId, p);
  }
  return p;
}

function otherMember(conv: Conversation, myId: number) {
  return conv.members.find((m) => m.user.id !== myId);
}

function requireIdentity(): KeyPair {
  if (!identity) throw new Error('Encryption key unavailable');
  return identity;
}

export function getGroupKey(conv: Conversation, myId: number, version: number): Uint8Array {
  const ck = `${conv.id}:${version}`;
  const cached = groupKeys.get(ck);
  if (cached) return cached;
  const me = conv.members.find((m) => m.user.id === myId);
  const w = me?.wrapped_keys?.[String(version)];
  if (!w) throw new Error('No key for this version');
  const key = unwrapGroupKey(w, requireIdentity().secretKey);
  groupKeys.set(ck, key);
  return key;
}
export function cacheGroupKey(convId: number, version: number, key: Uint8Array) {
  groupKeys.set(`${convId}:${version}`, key);
}

export async function encryptFor(conv: Conversation, myId: number, payload: Payload): Promise<Sealed & { key_version: number }> {
  const id = requireIdentity();
  if (conv.type === 'direct') {
    const other = otherMember(conv, myId);
    if (!other) throw new Error('Conversation has no other member');
    const pk = await getPeerPublic(other.user.id);
    return { ...boxEncrypt(payload, pk, id.secretKey), key_version: conv.key_version || 1 };
  }
  const key = getGroupKey(conv, myId, conv.key_version);
  return { ...secretEncrypt(payload, key), key_version: conv.key_version };
}

export async function decryptMsg(conv: Conversation, myId: number, msg: Pick<Message, 'ciphertext' | 'nonce' | 'key_version'>): Promise<Payload> {
  const id = requireIdentity();
  if (conv.type === 'direct') {
    const other = otherMember(conv, myId);
    if (!other) throw new Error('no peer');
    try {
      return boxDecrypt<Payload>(msg, await getPeerPublic(other.user.id), id.secretKey);
    } catch {
      return boxDecrypt<Payload>(msg, await getPeerPublic(other.user.id, true), id.secretKey);
    }
  }
  return secretDecrypt<Payload>(msg, getGroupKey(conv, myId, msg.key_version));
}

export function previewOf(p: Payload | null, type: Message['type'], failed: boolean, deleted: boolean): string {
  if (deleted) return 'This message was deleted';
  if (failed || !p) return type === 'system' ? 'Conversation update' : 'Unable to decrypt message';
  if (type === 'poll') return `Poll: ${p.poll?.question ?? ''}`;
  if (p.location) return p.location.live && !p.location.live.stopped ? 'Live location' : 'Location';
  if (p.contact) return `Contact: ${p.contact.name}`;
  if (p.gif) return 'GIF';
  if (type === 'file' && p.attachment?.mime.startsWith('video/')) return 'Video';
  if (type === 'image') return 'Photo';
  if (type === 'audio') {
    const d = p.duration;
    return d ? `Voice message (${Math.floor(d / 60)}:${String(d % 60).padStart(2, '0')})` : 'Voice message';
  }
  if (type === 'file') return p.attachment?.name ?? 'File';
  if (type === 'call') return p.call?.kind === 'missed' ? `Missed ${p.call.video ? 'video' : 'voice'} call` : 'Call';
  return p.text ?? '';
}
