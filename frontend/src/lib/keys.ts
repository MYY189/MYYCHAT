// Identity key lifecycle for this device.
import { b64, generateIdentity, publicFromSecret, unb64, type KeyPair } from './crypto';
import { keysApi } from '../api/endpoints';
import { lsGet, lsRemove, lsSet } from './util';
import type { KeyBackup } from './crypto';

const skName = (userId: number) => `chatsphere.sk.${userId}`;

export function loadLocalSecret(userId: number): Uint8Array | null {
  const v = lsGet(skName(userId));
  if (!v) return null;
  try {
    const sk = unb64(v);
    return sk.length === 32 ? sk : null;
  } catch {
    return null;
  }
}
export function storeLocalSecret(userId: number, sk: Uint8Array) {
  lsSet(skName(userId), b64(sk));
}
export function forgetLocalSecret(userId: number) {
  lsRemove(skName(userId));
}
export function pairFromSecret(sk: Uint8Array): KeyPair {
  return { secretKey: sk, publicKey: publicFromSecret(sk) };
}

export type KeyStatus =
  | { state: 'ready'; pair: KeyPair }
  | { state: 'needs_restore'; backup: KeyBackup | null; serverPublic: string };

/** Decide what to do after login. Publishes a new key when the server has none. */
export async function ensureIdentity(userId: number): Promise<KeyStatus> {
  const server = await keysApi.me();
  const local = loadLocalSecret(userId);
  if (local) {
    const pair = pairFromSecret(local);
    if (!server.public_key) {
      await keysApi.put(b64(pair.publicKey), null);
      return { state: 'ready', pair };
    }
    if (server.public_key === b64(pair.publicKey)) return { state: 'ready', pair };
    // Local key is stale (identity replaced elsewhere).
    return { state: 'needs_restore', backup: server.backup, serverPublic: server.public_key };
  }
  if (!server.public_key) return { state: 'ready', pair: await createFreshIdentity(userId) };
  return { state: 'needs_restore', backup: server.backup, serverPublic: server.public_key };
}

export async function createFreshIdentity(userId: number): Promise<KeyPair> {
  const pair = generateIdentity();
  storeLocalSecret(userId, pair.secretKey);
  await keysApi.put(b64(pair.publicKey), null);
  return pair;
}
