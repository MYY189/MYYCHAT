import nacl from 'tweetnacl';
import { decodeUTF8 } from 'tweetnacl-util';
import { secretDecrypt, secretEncrypt } from './crypto';
import type { NoteRow } from '../api/endpoints';

export interface NotePayload {
  title: string;
  body: string;
}
export interface Note extends NotePayload {
  id: number;
  pinned: boolean;
  created_at: string;
  updated_at: string;
  failed: boolean;
}

/** A key only this user's secret key can produce. It is never sent anywhere. */
export function noteKey(secret: Uint8Array): Uint8Array {
  const label = decodeUTF8('myy-notes-v1');
  const joined = new Uint8Array(secret.length + label.length);
  joined.set(secret);
  joined.set(label, secret.length);
  return nacl.hash(joined).slice(0, nacl.secretbox.keyLength);
}
export const sealNote = (p: NotePayload, key: Uint8Array) => secretEncrypt(p, key);
export function openNote(row: NoteRow, key: Uint8Array): Note {
  const base = { id: row.id, pinned: row.pinned, created_at: row.created_at, updated_at: row.updated_at };
  try {
    const p = secretDecrypt<NotePayload>(row, key);
    return { ...base, title: String(p.title ?? ''), body: String(p.body ?? ''), failed: false };
  } catch {
    return { ...base, title: '', body: '', failed: true };
  }
}
export const noteTitle = (n: Pick<Note, 'title' | 'body'>) => n.title.trim() || n.body.trim().split('\n')[0]?.slice(0, 60) || 'Untitled note';
export const sortNotes = (list: Note[]) =>
  [...list].sort((a, b) => Number(b.pinned) - Number(a.pinned) || +new Date(b.updated_at) - +new Date(a.updated_at) || b.id - a.id);
