// Backup copies of the (already passphrase-encrypted) identity key.
// The file never contains the raw key: it holds the same salt / nonce / ciphertext that the server keeps, made with
// the passphrase. Google Drive gets it in the app's hidden "appDataFolder", so it does not show up in the user's files
// and our server never receives a Google token. No encryption code is touched here.
import type { KeyBackup } from './crypto';
import { loadScript } from './util';

export const BACKUP_FILE_NAME = 'myy-key-backup.json';
export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.appdata';

export interface BackupFile {
  app: 'MYY';
  version: 1;
  public_key: string;
  backup: KeyBackup;
  created_at: string;
}

export function makeBackupFile(publicKey: string, backup: KeyBackup, now = new Date()): BackupFile {
  return { app: 'MYY', version: 1, public_key: publicKey, backup, created_at: now.toISOString() };
}

/** Parses and validates text from a Drive file or an uploaded file. Throws a readable message when it is not a MYYCHAT backup. */
export function parseBackupFile(text: string): BackupFile {
  let o: unknown;
  try {
    o = JSON.parse(text);
  } catch {
    throw new Error('This file is not a MYYCHAT key backup.');
  }
  const f = o as Partial<BackupFile> | null;
  const b = f?.backup as Partial<KeyBackup> | undefined;
  const ok =
    !!f && f.app === 'MYY' && f.version === 1 && typeof f.public_key === 'string' && !!b &&
    typeof b.salt === 'string' && typeof b.nonce === 'string' && typeof b.ciphertext === 'string' &&
    typeof b.iterations === 'number' && b.iterations >= 1000 && b.iterations <= 10_000_000;
  if (!ok) throw new Error('This file is not a MYYCHAT key backup.');
  return f as BackupFile;
}

type Fetch = typeof fetch;
interface TokenClient { requestAccessToken: (o?: { prompt?: string }) => void }
interface GisOauth2 {
  initTokenClient: (o: {
    client_id: string; scope: string;
    callback: (r: { access_token?: string; error?: string; error_description?: string }) => void;
    error_callback?: (e: { type?: string; message?: string }) => void;
  }) => TokenClient;
}

/** Asks the user (Google popup) for permission to use the app's private Drive folder. */
export async function requestDriveToken(clientId: string): Promise<string> {
  if (!clientId) throw new Error('Google is not set up on this server (GOOGLE_CLIENT_ID).');
  await loadScript('https://accounts.google.com/gsi/client', 'google-gsi');
  const oauth2 = (window.google as unknown as { accounts: { oauth2?: GisOauth2 } } | undefined)?.accounts.oauth2;
  if (!oauth2) throw new Error('Google sign-in did not load. Check your connection and try again.');
  return new Promise<string>((resolve, reject) => {
    const client = oauth2.initTokenClient({
      client_id: clientId,
      scope: DRIVE_SCOPE,
      callback: (r) => (r.access_token ? resolve(r.access_token) : reject(new Error(r.error_description || r.error || 'Google access was not granted.'))),
      error_callback: (e) => reject(new Error(e.type === 'popup_closed' ? 'The Google window was closed.' : e.message || 'Google access was not granted.')),
    });
    client.requestAccessToken({ prompt: '' });
  });
}

async function driveJson(f: Fetch, token: string, url: string, init?: RequestInit): Promise<Response> {
  const res = await f(url, { ...init, headers: { Authorization: `Bearer ${token}`, ...(init?.headers ?? {}) } });
  if (res.status === 401 || res.status === 403) {
    throw new Error('Google Drive refused access. Allow the "app data" permission and make sure the Drive API is enabled for this app.');
  }
  if (!res.ok) throw new Error(`Google Drive error (${res.status}).`);
  return res;
}

async function findFileId(f: Fetch, token: string): Promise<string | null> {
  const q = encodeURIComponent(`name='${BACKUP_FILE_NAME}' and trashed=false`);
  const res = await driveJson(f, token, `https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&q=${q}&fields=files(id,modifiedTime)&orderBy=modifiedTime desc&pageSize=1`);
  const j = (await res.json()) as { files?: { id: string }[] };
  return j.files?.[0]?.id ?? null;
}

/** Creates or replaces the backup file in the hidden app folder. */
export async function saveToDrive(token: string, file: BackupFile, f: Fetch = fetch.bind(globalThis)): Promise<void> {
  const id = await findFileId(f, token);
  const boundary = `myy${Math.random().toString(36).slice(2)}`;
  const meta = id ? { name: BACKUP_FILE_NAME } : { name: BACKUP_FILE_NAME, parents: ['appDataFolder'] };
  const body =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n` +
    `--${boundary}\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(file)}\r\n--${boundary}--`;
  const url = id
    ? `https://www.googleapis.com/upload/drive/v3/files/${id}?uploadType=multipart`
    : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart';
  await driveJson(f, token, url, { method: id ? 'PATCH' : 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body });
}

/** Returns the backup stored in Drive, or null when there is none. */
export async function loadFromDrive(token: string, f: Fetch = fetch.bind(globalThis)): Promise<BackupFile | null> {
  const id = await findFileId(f, token);
  if (!id) return null;
  const res = await driveJson(f, token, `https://www.googleapis.com/drive/v3/files/${id}?alt=media`);
  return parseBackupFile(await res.text());
}
