// QR device linking: the signed-in device seals the identity secret key to the new device's ephemeral public
// key with nacl.box. The server only relays the ciphertext and never sees the key or the passphrase backup.
import nacl from 'tweetnacl';
import { b64, unb64 } from './crypto';

export const LINK_PREFIX = 'myy-link';

export const linkPayload = (code: string, pub: Uint8Array) => `${LINK_PREFIX}:${code}:${b64(pub)}`;

/** Accepts the scanned text or a pasted code. Returns null when it is not a MYYCHAT link code. */
export function parseLinkPayload(text: string): { code: string; publicKey: string } | null {
  const m = /^myy-link:([A-Za-z0-9_-]{4,24}):([A-Za-z0-9+/]{43}=)$/.exec(text.trim());
  return m ? { code: m[1], publicKey: m[2] } : null;
}

export interface SealedIdentity {
  eph_public: string;
  nonce: string;
  box: string;
}

/** Signed-in device: seal the identity secret key for the new device. */
export function sealIdentity(identitySecret: Uint8Array, newDevicePublic: string): SealedIdentity {
  const eph = nacl.box.keyPair();
  const nonce = nacl.randomBytes(nacl.box.nonceLength);
  const box = nacl.box(identitySecret, nonce, unb64(newDevicePublic), eph.secretKey);
  eph.secretKey.fill(0);
  return { eph_public: b64(eph.publicKey), nonce: b64(nonce), box: b64(box) };
}

/** New device: open the sealed identity key. Throws when it was not sealed for this device. */
export function openIdentity(s: SealedIdentity, mySecret: Uint8Array): Uint8Array {
  const out = nacl.box.open(unb64(s.box), unb64(s.nonce), unb64(s.eph_public), mySecret);
  if (!out || out.length !== 32) throw new Error('The key could not be opened.');
  return out;
}
