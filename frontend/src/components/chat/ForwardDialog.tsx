import { useState } from 'react';
import { Dialog } from '../Dialog';
import { Avatar } from '../Avatar';
import { useRealtime, type DecMsg } from '../../contexts/RealtimeContext';
import { useMe } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { attachmentUrl, encryptAndUpload } from '../../lib/attachments';
import { convAvatar, convTitle } from '../../lib/conv';
import type { Payload } from '../../lib/e2ee';

export const canForward = (m: DecMsg) => !m.deleted && !m.failed && !!m.payload && m.type !== 'call' && m.type !== 'system' && m.type !== 'poll';

export function ForwardDialog({ msg, onClose }: { msg: DecMsg; onClose: () => void }) {
  const rt = useRealtime();
  const me = useMe();
  const toast = useToast();
  const [sel, setSel] = useState<number[]>([]);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const convs = rt.convs.filter((c) => convTitle(c, me.id).toLowerCase().includes(q.toLowerCase()));

  const go = async () => {
    setBusy(true);
    try {
      const p = msg.payload!;
      let blob: Blob | null = null;
      if (p.attachment && msg.attachment) blob = await (await fetch(await attachmentUrl(msg.attachment.id, msg.attachment.url, p.attachment))).blob();
      for (const id of sel) {
        let payload: Payload = { ...p, forwarded: true };
        if (payload.location?.live) payload = { ...payload, location: { ...payload.location, live: undefined } };
        let attachmentId: number | null = null;
        if (blob && p.attachment) {
          // every copy gets its own fresh key, so forwarding never shares keys between chats
          const up = await encryptAndUpload(blob, p.attachment.name, p.attachment.mime, { duration: p.duration, waveform: p.waveform, w: p.w, h: p.h, videoDuration: p.videoDuration, text: p.text, forwarded: true });
          payload = up.payload;
          attachmentId = up.attachmentId;
        }
        await rt.send(id, { payload, msgType: msg.type === 'poll' ? 'text' : msg.type, attachmentId });
      }
      toast.success(`Forwarded to ${sel.length} chat${sel.length === 1 ? '' : 's'}`);
      onClose();
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog title="Forward to…" onClose={onClose} footer={
      <>
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" disabled={!sel.length || busy} onClick={() => void go()}>{busy ? 'Sending…' : `Forward${sel.length ? ` (${sel.length})` : ''}`}</button>
      </>
    }>
      <input className="search-in" placeholder="Search chats" aria-label="Search chats" value={q} onChange={(e) => setQ(e.target.value)} />
      <ul className="plist pick-list" style={{ maxHeight: 320, overflow: 'auto' }}>
        {convs.map((c) => (
          <li key={c.id}>
            <input type="checkbox" id={`fw-${c.id}`} checked={sel.includes(c.id)} onChange={(e) => setSel((s) => (e.target.checked ? [...s, c.id] : s.filter((x) => x !== c.id)))} />
            <label htmlFor={`fw-${c.id}`} className="fw-label"><Avatar name={convTitle(c, me.id)} src={convAvatar(c, me.id)} id={c.id} size={36} /><span className="pname">{convTitle(c, me.id)}</span></label>
          </li>
        ))}
        {convs.length === 0 && <li className="hint">No chats found.</li>}
      </ul>
    </Dialog>
  );
}
