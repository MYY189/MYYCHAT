import { useEffect, useState } from 'react';
import type { Conversation } from '../../api/types';
import type { DecMsg } from '../../contexts/RealtimeContext';
import { attachmentUrl } from '../../lib/attachments';
import { tickFor, memberName } from '../../lib/conv';
import { fmtBytes, fmtTime, saveBlob, fmtElapsed, fmtDateTime } from '../../lib/util';
import { CallCard } from './CallCard';
import { ReportDialog } from './GroupChatBits';
import { Icon, Ticks } from '../Icon';
import { VoicePlayer } from './VoicePlayer';
import type { Payload } from '../../lib/e2ee';
import { useRealtime } from '../../contexts/RealtimeContext';
import { RichText } from '../RichText';
import { ContactCard, GifCard, LocationCard, PollCard, QUICK, ReactionRow, VideoThumb } from './RichCards';
import { canForward } from './ForwardDialog';

function useAttachment(m: DecMsg, auto: boolean) {
  const [url, setUrl] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const att = m.payload?.attachment;
  const id = m.attachment?.id;
  const src = m.attachment?.url ?? '';
  useEffect(() => {
    if (!auto || !att || id == null) return;
    let alive = true;
    attachmentUrl(id, src, att).then((u) => alive && setUrl(u)).catch((e: Error) => alive && setErr(e.message));
    return () => {
      alive = false;
    };
  }, [auto, att, id, src]);
  return { url, err, att, id, src };
}

function Attachment({ m, onOpen }: { m: DecMsg; onOpen: () => void }) {
  const isVideo = m.type === 'file' && !!m.payload?.attachment?.mime.startsWith('video/');
  const auto = m.type === 'image' || m.type === 'audio';
  const { url, err, att, id, src } = useAttachment(m, auto);
  const [busy, setBusy] = useState(false);
  if (!att) return null;
  if (isVideo) return <VideoThumb m={m} onOpen={onOpen} />;
  if (err) return <p className="att-err">Attachment unavailable: {err}</p>;
  if (m.type === 'image') return url ? <button type="button" className="att-open" onClick={onOpen} aria-label="Open photo"><img className="att-img" src={url} alt={att.name || 'Photo'} loading="lazy" /></button> : <div className="att-img skeleton" aria-busy="true" />;
  if (m.type === 'audio')
    return url ? <VoicePlayer url={url} duration={m.payload?.duration} waveform={m.payload?.waveform} /> : <div className="att-audio skeleton" aria-busy="true" />;
  const download = async () => {
    if (id == null) return;
    setBusy(true);
    try {
      const u = await attachmentUrl(id, src, att);
      const blob = await (await fetch(u)).blob();
      saveBlob(blob, att.name || 'file');
    } catch {
      /* surfaced via err state on next render */
    } finally {
      setBusy(false);
    }
  };
  return (
    <button type="button" className="att-file" onClick={() => void download()} disabled={busy} aria-label={`Download ${att.name}`}>
      <Icon name="download" />
      <span className="att-name">{att.name}</span>
      <span className="muted small">{fmtBytes(att.size)}</span>
    </button>
  );
}

export function callText(p: Payload | null): string {
  const c = p?.call;
  if (!c) return 'Call';
  const k = c.video ? 'video call' : 'voice call';
  if (c.kind === 'missed') return `Missed ${k}`;
  if (c.kind === 'declined') return `Declined ${k}`;
  return `${c.video ? 'Video' : 'Voice'} call${c.duration ? ` · ${fmtElapsed(c.duration * 1000)}` : ''}`;
}

export interface BubbleProps {
  m: DecMsg;
  conv: Conversation;
  meId: number;
  quoted: DecMsg | null;
  onReply: (m: DecMsg) => void;
  onEdit: (m: DecMsg) => void;
  onDelete: (m: DecMsg) => void;
  onRetry: (m: DecMsg) => void;
  onJumpTo: (id: number) => void;
  onOpenMedia: (m: DecMsg) => void;
  onForward: (m: DecMsg) => void;
}

/** Small label for disappearing messages: time left, e.g. 23h, 6d. */
export function ttlLeft(iso: string): string {
  const s = Math.max(0, (new Date(iso).getTime() - Date.now()) / 1000);
  if (s < 90) return '<1m';
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  return `${Math.round(s / 86400)}d`;
}

export function MessageBubble({ m, conv, meId, quoted, onReply, onEdit, onDelete, onRetry, onJumpTo, onOpenMedia, onForward }: BubbleProps) {
  const rt = useRealtime();
  const [menu, setMenu] = useState(false);
  const [react, setReact] = useState(false);
  const mine = m.sender_id === meId;
  const myRole = conv.type === 'group' ? conv.members.find((x) => x.user.id === meId)?.role : undefined;
  const senderRole = conv.members.find((x) => x.user.id === m.sender_id)?.role;
  const moderates = !mine && m.id > 0 && (myRole === 'admin' || (myRole === 'moderator' && senderRole === 'member'));
  const reportable = !mine && conv.type === 'group' && m.id > 0 && !m.deleted;
  const [report, setReport] = useState(false);

  if (m.type === 'call') return <CallCard m={m} conv={conv} mine={mine} meId={meId} />;
  if (m.type === 'system') {
    return (
      <div className="sys-msg" id={`m-${m.id}`}>
        <Icon name="info" size={14} />
        <span>Conversation update</span>
        <time>{fmtTime(m.created_at)}</time>
      </div>
    );
  }

  const editable = mine && m.id > 0 && !m.deleted && m.type === 'text' && Date.now() - new Date(m.created_at).getTime() < 15 * 60 * 1000;
  const tick = mine ? tickFor(conv, m, meId) : null;
  const text = m.payload?.text;

  return (
    <div className={`msg ${mine ? 'mine' : 'theirs'}`} id={`m-${m.id}`}>
      <div className={`bubble ${m.deleted ? 'deleted' : ''} ${m.failed ? 'failed' : ''}`}>
        {!mine && conv.type === 'group' && <span className="sender" style={{ color: `hsl(${(m.sender_id * 47) % 360} 45% 45%)` }}>{memberName(conv, m.sender_id)}</span>}
        {m.reply_to != null && !m.deleted && (
          <button type="button" className="quote" onClick={() => onJumpTo(m.reply_to!)} aria-label="Jump to replied message">
            <strong>{quoted ? (quoted.sender_id === meId ? 'You' : memberName(conv, quoted.sender_id)) : 'Message'}</strong>
            <span>{quoted ? (quoted.deleted ? 'Deleted message' : quoted.payload?.text || quoted.payload?.attachment?.name || (quoted.failed ? 'Unable to decrypt message' : 'Attachment')) : 'Earlier message'}</span>
          </button>
        )}
        {m.deleted ? (
          <p className="deleted-text"><Icon name="ban" size={14} /> This message was deleted</p>
        ) : m.failed ? (
          <p className="failed-text"><Icon name="lock" size={14} /> Unable to decrypt message</p>
        ) : (
          <>
            {m.payload?.forwarded && <span className="fwd-tag"><Icon name="forward" size={13} /> Forwarded</span>}
            {m.type === 'poll' ? <PollCard m={m} mine={mine} /> : <Attachment m={m} onOpen={() => onOpenMedia(m)} />}
            {m.payload?.location && <LocationCard m={m} mine={mine} />}
            {m.payload?.contact && <ContactCard m={m} />}
            {m.payload?.gif && <GifCard gif={m.payload.gif} />}
            {text && <RichText className="text" text={text} meId={meId} people={conv.members.map((x) => ({ id: x.user.id, name: x.user.name }))} />}
          </>
        )}
        <span className="meta">
          {m.edited_at && !m.deleted && !m.payload?.location?.live && <em>edited</em>}
          {m.expires_at && !m.deleted && <span className="grp-ttl" title={`Disappears ${fmtDateTime(m.expires_at)}`} aria-label={`Disappears in ${ttlLeft(m.expires_at)}`}><Icon name="clock" size={11} /> {ttlLeft(m.expires_at)}</span>}
          <time dateTime={m.created_at}>{fmtTime(m.created_at)}</time>
          {tick && !m.deleted && <Ticks state={tick} />}
        </span>
        {!m.deleted && m.id > 0 && <ReactionRow m={m} meId={meId} onReact={(e) => void rt.react(m, e)} />}
        {m.pending === 'failed' && (
          <button type="button" className="retry" onClick={() => onRetry(m)}>Not sent. Tap to retry</button>
        )}
        {!m.deleted && m.id > 0 && (
          <div className="msg-actions">
            <button type="button" className="icon-btn sm" aria-label="React" aria-expanded={react} onClick={() => setReact((v) => !v)}><Icon name="smile" size={16} /></button>
            <button type="button" className="icon-btn sm" aria-label="Reply" onClick={() => onReply(m)}><Icon name="reply" size={16} /></button>
            {react && (
              <div className="popover react-pop" role="menu" aria-label="Pick a reaction" onMouseLeave={() => setReact(false)}>
                {QUICK.map((e) => <button key={e} role="menuitem" aria-label={`React ${e}`} onClick={() => { setReact(false); void rt.react(m, (m.reactions ?? []).some((r) => r.emoji === e && r.user_ids.includes(meId)) ? null : e); }}>{e}</button>)}
              </div>
            )}
            <button type="button" className="icon-btn sm" aria-label="More actions" aria-expanded={menu} onClick={() => setMenu((v) => !v)}><Icon name="more" size={16} /></button>
            {menu && (
              <div className="popover" role="menu" onMouseLeave={() => setMenu(false)}>
                {text && <button role="menuitem" onClick={() => { void navigator.clipboard?.writeText(text); setMenu(false); }}><Icon name="copy" size={16} /> Copy</button>}
                {canForward(m) && <button role="menuitem" onClick={() => { setMenu(false); onForward(m); }}><Icon name="forward" size={16} /> Forward</button>}
                {editable && <button role="menuitem" onClick={() => { setMenu(false); onEdit(m); }}><Icon name="edit" size={16} /> Edit</button>}
                {(mine || moderates) && <button role="menuitem" className="danger-text" onClick={() => { setMenu(false); onDelete(m); }}><Icon name="trash" size={16} /> Delete for everyone</button>}
                {reportable && <button role="menuitem" onClick={() => { setMenu(false); setReport(true); }}><Icon name="ban" size={16} /> Report</button>}
              </div>
            )}
          </div>
        )}
      </div>
      {report && <ReportDialog messageId={m.id} onClose={() => setReport(false)} />}
    </div>
  );
}
