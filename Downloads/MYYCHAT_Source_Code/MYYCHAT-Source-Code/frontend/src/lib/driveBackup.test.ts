import { describe, expect, it } from 'vitest';
import { BACKUP_FILE_NAME, loadFromDrive, makeBackupFile, parseBackupFile, saveToDrive } from './driveBackup';
import { encryptBackup, generateIdentity, restoreBackup, b64 } from './crypto';

const sample = { salt: 'c2FsdA==', nonce: 'bm9uY2U=', ciphertext: 'Y2lwaGVy', iterations: 310000 };

function fakeDrive() {
  const files = new Map<string, string>();
  const calls: string[] = [];
  const f = (async (url: string, init?: RequestInit) => {
    calls.push(`${init?.method ?? 'GET'} ${url.split('?')[0]}`);
    const u = new URL(url);
    if (u.pathname === '/drive/v3/files' && !init?.method) {
      return new Response(JSON.stringify({ files: [...files.keys()].map((id) => ({ id })).slice(0, 1) }));
    }
    if (u.pathname.startsWith('/upload/drive/v3/files')) {
      const id = u.pathname.split('/').pop() === 'files' ? 'file1' : u.pathname.split('/').pop()!;
      const text = String(init!.body);
      const content = text.split('Content-Type: application/json\r\n\r\n')[1].split('\r\n--')[0];
      files.set(id, content);
      return new Response('{}');
    }
    if (u.searchParams.get('alt') === 'media') return new Response(files.get(u.pathname.split('/').pop()!)!);
    return new Response('nope', { status: 404 });
  }) as unknown as typeof fetch;
  return { f, files, calls };
}

describe('backup file', () => {
  it('round-trips and validates', () => {
    const file = makeBackupFile('pk', sample, new Date('2026-01-01T00:00:00Z'));
    expect(parseBackupFile(JSON.stringify(file))).toEqual(file);
    expect(() => parseBackupFile('not json')).toThrow(/not a MYYCHAT/);
    expect(() => parseBackupFile(JSON.stringify({ app: 'X' }))).toThrow(/not a MYYCHAT/);
    expect(() => parseBackupFile(JSON.stringify({ ...file, backup: { ...sample, iterations: 5 } }))).toThrow(/not a MYYCHAT/);
  });
  it('contains no raw key and still unlocks with the passphrase', async () => {
    const kp = generateIdentity();
    const bk = await encryptBackup(kp.secretKey, 'correct horse', 1000);
    const text = JSON.stringify(makeBackupFile(b64(kp.publicKey), bk));
    expect(text).not.toContain(b64(kp.secretKey));
    const back = await restoreBackup(parseBackupFile(text).backup, 'correct horse');
    expect(b64(back)).toBe(b64(kp.secretKey));
    await expect(restoreBackup(parseBackupFile(text).backup, 'wrong')).rejects.toThrow();
  });
});

describe('Google Drive', () => {
  it('creates, then replaces the same file, and reads it back', async () => {
    const d = fakeDrive();
    expect(await loadFromDrive('tok', d.f)).toBeNull();
    await saveToDrive('tok', makeBackupFile('pk1', sample), d.f);
    expect(d.calls).toContain('POST https://www.googleapis.com/upload/drive/v3/files');
    await saveToDrive('tok', makeBackupFile('pk2', sample), d.f);
    expect(d.calls).toContain('PATCH https://www.googleapis.com/upload/drive/v3/files/file1');
    expect(d.files.size).toBe(1);
    expect((await loadFromDrive('tok', d.f))?.public_key).toBe('pk2');
    expect(BACKUP_FILE_NAME).toBe('myy-key-backup.json');
  });
  it('explains a refused permission', async () => {
    const f = (async () => new Response('', { status: 403 })) as unknown as typeof fetch;
    await expect(loadFromDrive('tok', f)).rejects.toThrow(/refused access/);
  });
});
