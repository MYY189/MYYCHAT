import { useEffect, useRef, useState } from 'react';
import { useMe } from '../../contexts/AuthContext';
import { useRealtime, type DecMsg } from '../../contexts/RealtimeContext';
import { useToast } from '../../contexts/ToastContext';
import { encryptAndUpload } from '../../lib/attachments';
import { EmojiPicker } from '../EmojiPicker';
import { Icon } from '../Icon';
import { VoiceRecorder, type VoiceClip } from './VoiceRecorder';
import { errMessage } from '../../api/client';
import { MediaEditor, type EditedMedia } from '../MediaEditor';
import { ContactDialog, GifDialog, LocationDialog, PollDialog, type PollDraft } from './AttachDialogs';
import type { Payload } from '../../lib/e2ee';
import type { Mentionable } from '../../api/types';
import { MentionBox } from '../MentionBox';
import { ScheduledDialog } from './GroupChatBits';
import { fmtDateTime } from '../../lib/util';

interface Props {
  convId: number;
  reply: DecMsg | null;
  editing: DecMsg | null;
  onClearReply: () => void;
  onClearEdit: () => void;
  replyLabel: (m: DecMsg) => string;
  /** The other people in this chat, offered when you type @. */
  people?: Mentionable[];
}

export function Composer({ convId, reply, editing, onClearReply, onClearEdit, replyLabel, people }: Props) {
  const rt = useRealtime();
  const toast = useToast();
  const conv = rt.convs.find((c) => c.id === convId);
  const meId = useMe().id;
  const [text, setText] = useState('');
  const [emoji, setEmoji] = useState(false);
  const [recording, setRecording] = useState(false);
  const [uploading, setUploading] = useState(false);
  const ta = useRef<HTMLTextAreaElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const typingStop = useRef<number | null>(null);
  const media = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const [menu, setMenu] = useState(false);
  const [editFile, setEditFile] = useState<File | null>(null);
  const [dialog, setDialog] = useState<null | 'loc' | 'contact' | 'poll' | 'gif' | 'sched'>(null);

  useEffect(() => {
    setText(editing?.payload?.text ?? '');
    if (editing) ta.current?.focus();
  }, [editing]);
  useEffect(() => {
    setText('');
    setEmoji(false);
  }, [convId]);
  useEffect(() => {
    if (reply) ta.current?.focus();
  }, [reply]);
  useEffect(() => () => {
    if (typingStop.current) window.clearTimeout(typingStop.current);
  }, []);

  useEffect(() => {
    const el = ta.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, [text]);

  const typing = (v: string) => {
    setText(v);
    if (editing) return;
    if (v) {
      rt.setTyping(convId, true);
      if (typingStop.current) window.clearTimeout(typingStop.current);
      typingStop.current = window.setTimeout(() => rt.setTyping(convId, false), 3000);
    } else rt.setTyping(convId, false);
  };

  const submit = async () => {
    const t = text.trim();
    if (!t) return;
    if (editing) {
      const m = editing;
      onClearEdit();
      setText('');
      if (t !== m.payload?.text) await rt.edit(m, t);
      return;
    }
    const replyTo = reply?.id && reply.id > 0 ? reply.id : null;
    setText('');
    setEmoji(false);
    onClearReply();
    rt.setTyping(convId, false);
    await rt.send(convId, { payload: { text: t }, msgType: 'text', replyTo });
  };

  const sendFile = async (f: File, asDoc = false) => {
    setUploading(true);
    try {
      const isImg = f.type.startsWith('image/') && !asDoc;
      const up = await encryptAndUpload(f, f.name, f.type || 'application/octet-stream');
      await rt.send(convId, { payload: up.payload, msgType: isImg ? 'image' : 'file', attachmentId: up.attachmentId, replyTo: reply?.id && reply.id > 0 ? reply.id : null });
      onClearReply();
    } catch (e) {
      toast.error(new Error(errMessage(e)));
    } finally {
      setUploading(false);
    }
  };

  const replyId = () => (reply?.id && reply.id > 0 ? reply.id : null);
  const sendEdited = async (m: EditedMedia) => {
    setEditFile(null);
    setUploading(true);
    try {
      const video = m.mime.startsWith('video/');
      const up = await encryptAndUpload(m.blob, m.name, m.mime, { w: m.w || undefined, h: m.h || undefined, videoDuration: video && m.duration ? Math.round(m.duration) : undefined, text: m.caption.trim() || undefined });
      await rt.send(convId, { payload: up.payload, msgType: video ? 'file' : 'image', attachmentId: up.attachmentId, replyTo: replyId() });
      onClearReply();
    } catch (e) {
      toast.error(new Error(errMessage(e)));
    } finally {
      setUploading(false);
    }
  };
  const sendRich = async (payload: Payload) => {
    await rt.send(convId, { payload, msgType: 'text', replyTo: replyId() });
    onClearReply();
  };
  const sendPoll = async (d: PollDraft) => {
    await rt.send(convId, { payload: { poll: { question: d.question, options: d.options } }, msgType: 'poll', replyTo: replyId(), poll: { option_count: d.options.length, multiple: d.multiple, closes_at: d.closes_at } });
    onClearReply();
  };
  const pickMedia = (f: File | undefined) => {
    if (!f) return;
    if (f.type.startsWith('image/') && f.type !== 'image/gif') setEditFile(f);
    else if (f.type.startsWith('video/') || f.type === 'image/gif') setEditFile(f);
    else void sendFile(f, true);
  };

  const sendVoice = async (clip: VoiceClip) => {
    setRecording(false);
    setUploading(true);
    try {
      const ext = clip.mime.includes('ogg') ? 'ogg' : clip.mime.includes('mp4') ? 'm4a' : 'webm';
      const up = await encryptAndUpload(clip.blob, `voice-${Date.now()}.${ext}`, clip.mime, { duration: clip.duration, waveform: clip.waveform });
      await rt.send(convId, { payload: up.payload, msgType: 'audio', attachmentId: up.attachmentId });
    } catch (e) {
      toast.error(new Error(errMessage(e)));
    } finally {
      setUploading(false);
    }
  };

  const mine = conv?.members.find((m) => m.user.id === meId);
  const mutedUntil = mine?.muted_until && new Date(mine.muted_until).getTime() > Date.now() ? mine.muted_until : null;
  const slow = conv?.type === 'group' && mine?.role !== 'admin' ? conv.slow_mode_seconds ?? 0 : 0;

  if (recording) {
    return (
      <VoiceRecorder
        onSend={(clip) => void sendVoice(clip)}
        onCancel={(reason) => {
          setRecording(false);
          if (reason) toast.error(new Error(reason));
        }}
      />
    );
  }

  return (
    <div className="composer-wrap">
      {(reply || editing) && (
        <div className="composer-ctx">
          <Icon name={editing ? 'edit' : 'reply'} size={16} />
          <span>{editing ? 'Editing message' : `Replying to ${replyLabel(reply!)}`}</span>
          <span className="grow ellipsis muted">{(editing ?? reply)?.payload?.text ?? ''}</span>
          <button className="icon-btn sm" aria-label="Cancel" onClick={() => (editing ? (onClearEdit(), setText('')) : onClearReply())}><Icon name="close" size={16} /></button>
        </div>
      )}
      {mutedUntil && <p className="grp-note" role="status"><Icon name="ban" size={13} /> You are muted in this group until {fmtDateTime(mutedUntil)}.</p>}
      {!mutedUntil && slow > 0 && <p className="grp-note" role="status"><Icon name="gauge" size={13} /> Slow mode: one message every {slow >= 60 ? `${Math.round(slow / 60)} min` : `${slow}s`}.</p>}
      {emoji && <EmojiPicker onPick={(e) => { setText((t) => t + e); ta.current?.focus(); }} />}
      <div className="composer">
        <button className="icon-btn" aria-label="Emoji" aria-expanded={emoji} style={menu ? { position: 'relative', zIndex: 41 } : undefined} onClick={() => { setMenu(false); setEmoji((v) => !v); }}><Icon name="smile" /></button>
        <div className="attach-anchor">
          <button className="icon-btn" aria-label="Attach" aria-haspopup="menu" aria-expanded={menu} onClick={() => { setEmoji(false); setMenu((v) => !v); }} disabled={uploading || !!editing}><Icon name="attach" /></button>
          {menu && (
            <>
              <div className="attach-scrim" onClick={() => setMenu(false)} />
              <div className="attach-menu" role="menu" aria-label="Attach">
                <button role="menuitem" style={{ ['--c' as string]: '#7f66ff' }} onClick={() => { setMenu(false); media.current?.click(); }}><i><Icon name="image" size={22} /></i>Photos &amp; videos</button>
                <button role="menuitem" style={{ ['--c' as string]: '#ff2d6f' }} onClick={() => { setMenu(false); camera.current?.click(); }}><i><Icon name="camera" size={22} /></i>Camera</button>
                <button role="menuitem" style={{ ['--c' as string]: '#5157ff' }} onClick={() => { setMenu(false); file.current?.click(); }}><i><Icon name="doc" size={22} /></i>Document</button>
                <button role="menuitem" style={{ ['--c' as string]: '#1fa855' }} onClick={() => { setMenu(false); setDialog('loc'); }}><i><Icon name="pinMap" size={22} /></i>Location</button>
                <button role="menuitem" style={{ ['--c' as string]: '#0a9bd8' }} onClick={() => { setMenu(false); setDialog('contact'); }}><i><Icon name="contactCard" size={22} /></i>Contact</button>
                <button role="menuitem" style={{ ['--c' as string]: '#f0a500' }} onClick={() => { setMenu(false); setDialog('poll'); }}><i><Icon name="pollBars" size={22} /></i>Poll</button>
                <button role="menuitem" style={{ ['--c' as string]: '#e0533d' }} onClick={() => { setMenu(false); setDialog('gif'); }}><i><Icon name="gif" size={22} /></i>GIF</button>
                <button role="menuitem" style={{ ['--c' as string]: '#6b7280' }} onClick={() => { setMenu(false); setDialog('sched'); }}><i><Icon name="clock" size={22} /></i>Scheduled</button>
              </div>
            </>
          )}
        </div>
        <input ref={file} type="file" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void sendFile(f, true); }} />
        <input ref={media} type="file" accept="image/*,video/*" hidden aria-label="Choose photo or video" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; pickMedia(f); }} />
        <input ref={camera} type="file" accept="image/*,video/*" capture="environment" hidden aria-label="Take a photo or video" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; pickMedia(f); }} />
        <MentionBox
          ref={ta as never}
          rows={1}
          value={text}
          candidates={people}
          placeholder={editing ? 'Edit message' : 'Write a message'}
          aria-label="Message"
          onChange={(v) => typing(v)}
          onPaste={(e) => { const f = [...e.clipboardData.files].find((x) => x.type.startsWith('image/')); if (f) { e.preventDefault(); setEditFile(f); } }}
          onBlur={() => rt.setTyping(convId, false)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void submit();
            }
            if (e.key === 'Escape') {
              onClearReply();
              if (editing) onClearEdit();
            }
          }}
        />
        {text.trim() ? (
          <button className="btn btn-primary send" aria-label={editing ? 'Save edit' : 'Send message'} onClick={() => void submit()}><Icon name={editing ? 'check' : 'send'} size={18} /></button>
        ) : (
          <button className="icon-btn" aria-label="Record a voice note" onClick={() => setRecording(true)} disabled={uploading}><Icon name="mic" /></button>
        )}
      </div>
      {editFile && <MediaEditor file={editFile} onCancel={() => setEditFile(null)} onDone={sendEdited} />}
      {dialog === 'loc' && <LocationDialog onSend={(p) => void sendRich(p)} onClose={() => setDialog(null)} />}
      {dialog === 'contact' && <ContactDialog onSend={(p) => void sendRich(p)} onClose={() => setDialog(null)} />}
      {dialog === 'poll' && <PollDialog onSend={(d) => void sendPoll(d)} onClose={() => setDialog(null)} />}
      {dialog === 'sched' && conv && <ScheduledDialog conv={conv} initialText={text} onScheduled={() => { setText(''); }} onClose={() => setDialog(null)} />}
      {dialog === 'gif' && <GifDialog onSend={(g) => void sendRich({ gif: g })} onUpload={(f) => void sendFile(f)} onClose={() => setDialog(null)} />}
    </div>
  );
}
