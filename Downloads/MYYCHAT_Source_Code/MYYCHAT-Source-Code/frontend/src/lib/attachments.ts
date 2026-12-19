import { convApi } from '../api/endpoints';
import { decryptBlob, encryptBlob } from './crypto';
import type { Payload } from './e2ee';

export const MAX_UPLOAD = 25 * 1024 * 1024 - 64;

const urlCache = new Map<number, Promise<string>>();

export interface Uploaded {
  attachmentId: number;
  payload: Payload;
}

/** Encrypts a file client-side, uploads the blob and returns the payload that goes into the message ciphertext. */
export async function encryptAndUpload(file: Blob, name: string, mime: string, extra: Partial<Payload> = {}): Promise<Uploaded> {
  if (file.size > MAX_UPLOAD) throw new Error('Files can be at most 25 MB.');
  const data = new Uint8Array(await file.arrayBuffer());
  const sealed = encryptBlob(data);
  const ref = await convApi.upload(new Blob([sealed.blob as BlobPart]));
  urlCache.set(ref.id, Promise.resolve(URL.createObjectURL(new Blob([data as BlobPart], { type: mime }))));
  return {
    attachmentId: ref.id,
    payload: { ...extra, attachment: { key: sealed.key, nonce: sealed.nonce, name, mime, size: file.size } },
  };
}

/** Downloads, decrypts and returns an object URL for an attachment. Results are cached per attachment id. */
export function attachmentUrl(id: number, url: string, att: NonNullable<Payload['attachment']>): Promise<string> {
  let p = urlCache.get(id);
  if (!p) {
    p = (async () => {
      if (!url) throw new Error('Attachment is not available yet.');
      const res = await fetch(url, { credentials: 'include' });
      if (!res.ok) throw new Error('Could not download the attachment.');
      const enc = new Uint8Array(await res.arrayBuffer());
      const plain = decryptBlob(enc, att.key, att.nonce);
      return URL.createObjectURL(new Blob([plain as BlobPart], { type: att.mime || 'application/octet-stream' }));
    })();
    p.catch(() => urlCache.delete(id));
    urlCache.set(id, p);
  }
  return p;
}
