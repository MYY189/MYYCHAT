import { describe, it, expect } from 'vitest';
import {
  generateIdentity, boxEncrypt, boxDecrypt, newGroupKey, secretEncrypt, secretDecrypt,
  wrapGroupKey, unwrapGroupKey, encryptBackup, restoreBackup, fingerprint, safetyNumber,
  encryptBlob, decryptBlob, publicFromSecret, b64,
} from './crypto';

describe('crypto', () => {
  it('box round trip between two key pairs', () => {
    const a = generateIdentity();
    const b = generateIdentity();
    const sealed = boxEncrypt({ text: 'héllo 👋' }, b.publicKey, a.secretKey);
    expect(boxDecrypt<{ text: string }>(sealed, a.publicKey, b.secretKey).text).toBe('héllo 👋');
    // sender can read own message using the recipient public key
    expect(boxDecrypt<{ text: string }>(sealed, b.publicKey, a.secretKey).text).toBe('héllo 👋');
    const c = generateIdentity();
    expect(() => boxDecrypt(sealed, a.publicKey, c.secretKey)).toThrow();
  });

  it('group key wrap/unwrap and secretbox', () => {
    const creator = generateIdentity();
    const member = generateIdentity();
    const gk = newGroupKey();
    const w = wrapGroupKey(gk, member.publicKey, creator.secretKey, creator.publicKey);
    expect(w.sender_public_key).toBe(b64(creator.publicKey));
    const got = unwrapGroupKey(w, member.secretKey);
    expect(b64(got)).toBe(b64(gk));
    const msg = secretEncrypt({ text: 'team' }, gk);
    expect(secretDecrypt<{ text: string }>(msg, got).text).toBe('team');
    expect(() => unwrapGroupKey(w, creator.secretKey)).toThrow();
    expect(() => secretDecrypt(msg, newGroupKey())).toThrow();
  });

  it('backup with wrong and right passphrase', async () => {
    const kp = generateIdentity();
    const backup = await encryptBackup(kp.secretKey, 'correct horse', 1000);
    expect(backup.iterations).toBe(1000);
    await expect(restoreBackup(backup, 'wrong')).rejects.toThrow();
    const sk = await restoreBackup(backup, 'correct horse');
    expect(b64(sk)).toBe(b64(kp.secretKey));
    expect(b64(publicFromSecret(sk))).toBe(b64(kp.publicKey));
  });

  it('fingerprints are deterministic and symmetric', () => {
    const a = generateIdentity();
    const b = generateIdentity();
    expect(fingerprint(a.publicKey)).toBe(fingerprint(a.publicKey));
    expect(fingerprint(a.publicKey)).toMatch(/^(\d{5} ){5}\d{5}$/);
    expect(fingerprint(a.publicKey)).not.toBe(fingerprint(b.publicKey));
    expect(safetyNumber(a.publicKey, b.publicKey)).toBe(safetyNumber(b.publicKey, a.publicKey));
    expect(safetyNumber(a.publicKey, b.publicKey).split(' ')).toHaveLength(12);
  });

  it('attachment blob round trip', () => {
    const data = new Uint8Array([1, 2, 3, 4, 5]);
    const s = encryptBlob(data);
    expect(Array.from(decryptBlob(s.blob, s.key, s.nonce))).toEqual([1, 2, 3, 4, 5]);
    expect(() => decryptBlob(s.blob, b64(newGroupKey()), s.nonce)).toThrow();
  });
});
