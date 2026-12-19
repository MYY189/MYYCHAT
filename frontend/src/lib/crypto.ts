// Pure crypto helpers (tweetnacl + WebCrypto). Never logs plaintext or keys.
import nacl from 'tweetnacl';
import { decodeBase64, encodeBase64, decodeUTF8, encodeUTF8 } from 'tweetnacl-util';

export const b64 = encodeBase64;
export const unb64 = decodeBase64;

export interface KeyPair {
  publicKey: Uint8Array;
  secretKey: Uint8Array;
}
export interface Wrapped {
  nonce: string;
  ciphertext: string;
  sender_public_key: string;
}
export interface KeyBackup {
  salt: string;
  nonce: string;
  ciphertext: string;
  iterations: number;
}
export interface Sealed {
  ciphertext: string;
  nonce: string;
}

export const DEFAULT_ITERATIONS = 310000;

export function generateIdentity(): KeyPair {
  return nacl.box.keyPair();
}
export function publicFromSecret(sk: Uint8Array): Uint8Array {
  return nacl.box.keyPair.fromSecretKey(sk).publicKey;
}

const toBytes = (v: unknown): Uint8Array => decodeUTF8(JSON.stringify(v));
const fromBytes = <T>(b: Uint8Array): T => JSON.parse(encodeUTF8(b)) as T;

/* ---------- 1:1 (nacl.box) ---------- */
export function boxEncrypt(payload: unknown, theirPublic: Uint8Array, mySecret: Uint8Array): Sealed {
  const nonce = nacl.randomBytes(nacl.box.nonceLength);
  const ct = nacl.box(toBytes(payload), nonce, theirPublic, mySecret);
  return { ciphertext: b64(ct), nonce: b64(nonce) };
}
export function boxDecrypt<T>(s: Sealed, theirPublic: Uint8Array, mySecret: Uint8Array): T {
  const out = nacl.box.open(unb64(s.ciphertext), unb64(s.nonce), theirPublic, mySecret);
  if (!out) throw new Error('decrypt failed');
  return fromBytes<T>(out);
}

/* ---------- group (nacl.secretbox) ---------- */
export function newGroupKey(): Uint8Array {
  return nacl.randomBytes(nacl.secretbox.keyLength);
}
export function secretEncrypt(payload: unknown, key: Uint8Array): Sealed {
  const nonce = nacl.randomBytes(nacl.secretbox.nonceLength);
  return { ciphertext: b64(nacl.secretbox(toBytes(payload), nonce, key)), nonce: b64(nonce) };
}
export function secretDecrypt<T>(s: Sealed, key: Uint8Array): T {
  const out = nacl.secretbox.open(unb64(s.ciphertext), unb64(s.nonce), key);
  if (!out) throw new Error('decrypt failed');
  return fromBytes<T>(out);
}
export function wrapGroupKey(groupKey: Uint8Array, memberPublic: Uint8Array, mySecret: Uint8Array, myPublic: Uint8Array): Wrapped {
  const nonce = nacl.randomBytes(nacl.box.nonceLength);
  const ct = nacl.box(groupKey, nonce, memberPublic, mySecret);
  return { nonce: b64(nonce), ciphertext: b64(ct), sender_public_key: b64(myPublic) };
}
export function unwrapGroupKey(w: Wrapped, mySecret: Uint8Array): Uint8Array {
  const out = nacl.box.open(unb64(w.ciphertext), unb64(w.nonce), unb64(w.sender_public_key), mySecret);
  if (!out) throw new Error('unwrap failed');
  return out;
}

/* ---------- attachments ---------- */
export interface BlobSeal {
  blob: Uint8Array; // nonce is stored separately inside the message JSON
  key: string;
  nonce: string;
}
export function encryptBlob(data: Uint8Array): BlobSeal {
  const key = nacl.randomBytes(nacl.secretbox.keyLength);
  const nonce = nacl.randomBytes(nacl.secretbox.nonceLength);
  return { blob: nacl.secretbox(data, nonce, key), key: b64(key), nonce: b64(nonce) };
}
export function decryptBlob(blob: Uint8Array, key: string, nonce: string): Uint8Array {
  const out = nacl.secretbox.open(blob, unb64(nonce), unb64(key));
  if (!out) throw new Error('decrypt failed');
  return out;
}

/* ---------- passphrase backup ---------- */
async function deriveKey(passphrase: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const subtle = globalThis.crypto.subtle;
  const base = await subtle.importKey('raw', decodeUTF8(passphrase) as BufferSource, 'PBKDF2', false, ['deriveBits']);
  const bits = await subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations },
    base,
    256,
  );
  return new Uint8Array(bits);
}
export async function encryptBackup(secretKey: Uint8Array, passphrase: string, iterations = DEFAULT_ITERATIONS): Promise<KeyBackup> {
  const salt = nacl.randomBytes(16);
  const nonce = nacl.randomBytes(nacl.secretbox.nonceLength);
  const key = await deriveKey(passphrase, salt, iterations);
  const ct = nacl.secretbox(secretKey, nonce, key);
  return { salt: b64(salt), nonce: b64(nonce), ciphertext: b64(ct), iterations };
}
/** Throws if the passphrase is wrong. */
export async function restoreBackup(backup: KeyBackup, passphrase: string): Promise<Uint8Array> {
  const key = await deriveKey(passphrase, unb64(backup.salt), backup.iterations);
  const out = nacl.secretbox.open(unb64(backup.ciphertext), unb64(backup.nonce), key);
  if (!out) throw new Error('wrong passphrase');
  return out;
}

/* ---------- fingerprints / safety numbers ---------- */
function digitsFrom(bytes: Uint8Array, groups: number): string {
  const out: string[] = [];
  for (let i = 0; i < groups; i++) {
    let n = 0;
    for (let j = 0; j < 5; j++) n = (n * 256 + bytes[i * 5 + j]) % 100000;
    out.push(String(n).padStart(5, '0'));
  }
  return out.join(' ');
}
/** 30 digits, 6 groups of 5. */
export function fingerprint(publicKey: Uint8Array): string {
  return digitsFrom(nacl.hash(publicKey), 6);
}
/** Order-independent combined number for two users: 60 digits, 12 groups. */
export function safetyNumber(a: Uint8Array, b: Uint8Array): string {
  const [x, y] = compareBytes(a, b) <= 0 ? [a, b] : [b, a];
  const joined = new Uint8Array(x.length + y.length);
  joined.set(x, 0);
  joined.set(y, x.length);
  return digitsFrom(nacl.hash(joined), 12);
}
function compareBytes(a: Uint8Array, b: Uint8Array): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return a.length - b.length;
}
