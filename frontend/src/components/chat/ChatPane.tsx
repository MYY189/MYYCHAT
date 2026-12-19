import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useRealtime, type DecMsg } from '../../contexts/RealtimeContext';
import { useMe } from '../../contexts/AuthContext';
import { useCall } from '../../contexts/CallContext';
import { useToast } from '../../contexts/ToastContext';
import { Avatar } from '../Avatar';
import { Icon } from '../Icon';
import { Loading } from '../Feedback';
import { ConfirmDialog } from '../ConfirmDialog';
import { Composer } from './Composer';
import { MessageBubble } from './MessageBubble';
import { ChatInfo } from './ChatInfo';
import { GroupAutoApprove, WelcomeBanner } from './GroupChatBits';
import { ForwardDialog } from './ForwardDialog';
import { MediaViewer, isMediaMsg } from '../MediaViewer';
import { useTheme } from '../../contexts/ThemeContext';
import { useWallpaper, wallpaperStyle } from '../../lib/wallpaper';
import { convAvatar, convTitle, memberName, peerOf } from '../../lib/conv';
import { fmtDay, fmtLastSeen } from '../../lib/util';

export function ChatPane({ convId, onBack }: { convId: number; onBack: () => void }) {
  const rt = useRealtime();
  const me = useMe();
  const call = useCall();
  const toast = useToast();
  const conv = rt.convs.find((c) => c.id === convId);
  const wallpaper = useWallpaper(convId);
  const { theme } = useTheme();
  const msgs = useMemo(() => rt.messages[convId] ?? [], [rt.messages, convId]);
  const hasMore = !!rt.hasMore[convId];

  const [first, setFirst] = useState(true);
  const [older, setOlder] = useState(false);
  const [reply, setReply] = useState<DecMsg | null>(null);
  const [editing, setEditing] = useState<DecMsg | null>(null);
  const [del, setDel] = useState<DecMsg | null>(null);
  const [info, setInfo] = useState(false);
  const [viewId, setViewId] = useState<number | null>(null);
  const [fwd, setFwd] = useState<DecMsg | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const prevH = useRef<number | null>(null);
  const exists = !!conv;

  useEffect(() => {
    rt.setActive(convId);
    return () => rt.setActive(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [convId]);

  useEffect(() => {
    if (!exists) return;
    let alive = true;
    rt.loadMessages(convId)
      .catch((e) => toast.error(e))
      .finally(() => alive && setFirst(false));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [convId, exists]);

  useEffect(() => {
    if (msgs.length) rt.markRead(convId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [msgs.length, convId]);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (prevH.current != null) {
      el.scrollTop += el.scrollHeight - prevH.current;
      prevH.current = null;
      return;
    }
    const last = msgs[msgs.length - 1];
    if (last && last.sender_id === me.id && last.id < 0) stick.current = true;
    if (stick.current) el.scrollTop = el.scrollHeight;
  }, [msgs, first, me.id]);

  // Keyboard open/close or rotation resizes the list: keep the newest message in view, like WhatsApp.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const keep = () => {
      if (stick.current) el.scrollTop = el.scrollHeight;
    };
    const ro = new ResizeObserver(keep);
    ro.observe(el);
    const vv = window.visualViewport;
    vv?.addEventListener('resize', keep);
    return () => {
      ro.disconnect();
      vv?.removeEventListener('resize', keep);
    };
  }, [convId, conv ? 1 : 0]);

  const loadOlder = async () => {
    const el = scroller.current;
    if (!el || older || !hasMore) return;
    prevH.current = el.scrollHeight;
    setOlder(true);
    try {
      await rt.loadMessages(convId, true);
    } catch (e) {
      toast.error(e);
    } finally {
      setOlder(false);
      requestAnimationFrame(() => {
        prevH.current = null;
      });
    }
  };

  if (!conv) return rt.loaded ? (
    <div className="center-fill col"><p className="muted">This conversation is not available.</p><button className="btn" onClick={onBack}>Back to chats</button></div>
  ) : <Loading />;

  const peer = peerOf(conv, me.id);
  const pres = peer ? rt.presence[peer.id] : undefined;
  const typingIds = rt.typing[convId] ?? [];
  const status = typingIds.length
    ? conv.type === 'group' ? `${typingIds.map((u) => memberName(conv, u)).join(', ')} typing…` : 'typing…'
    : peer
      ? pres?.online ? 'online' : pres?.last_seen ? fmtLastSeen(pres.last_seen) : ''
      : conv.members.map((m) => m.user.id === me.id ? 'You' : m.user.name).join(', ');
  const title = convTitle(conv, me.id);
  const byId = new Map(msgs.map((m) => [m.id, m]));
  const mediaItems = msgs.filter((m) => m.id > 0 && isMediaMsg(m));
  const busyCall = call.call.phase !== 'idle';

  const jump = (id: number) => {
    const el = document.getElementById(`m-${id}`);
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    el?.classList.add('flash');
    window.setTimeout(() => el?.classList.remove('flash'), 1400);
  };

  let lastDay = '';
  return (
    <section className="chat" aria-label={`Chat with ${title}`}>
      <header className="chat-head">
        <button className="icon-btn back-btn" aria-label="Back to chats" onClick={onBack}><Icon name="back" /></button>
        <button className="chat-title" onClick={() => setInfo(true)} aria-label={`${title}, open chat info`}>
          <Avatar name={title} src={convAvatar(conv, me.id)} id={conv.type === 'group' ? `g${conv.id}` : peer?.id} size={40} online={peer ? !!pres?.online : undefined} />
          <span className="col">
            <strong className="ellipsis">{title}</strong>
            <span className={`small ellipsis ${typingIds.length ? 'typing-text' : 'muted'}`}>{status}</span>
          </span>
        </button>
        {peer && (
          <>
            <button className="icon-btn" aria-label="Voice call" title="Voice call" disabled={busyCall} onClick={() => void call.start(peer.id, peer.name, false)}><Icon name="phone" /></button>
            <button className="icon-btn" aria-label="Video call" title="Video call" disabled={busyCall} onClick={() => void call.start(peer.id, peer.name, true)}><Icon name="video" /></button>
          </>
        )}
        <button className="icon-btn" aria-label="Chat info" title="Chat info" onClick={() => setInfo(true)}><Icon name="info" />{!!conv.pending_requests && <i className="badge grp-req-badge" aria-hidden="true">{conv.pending_requests}</i>}</button>
      </header>
      <div className="chat-scroll" ref={scroller} style={wallpaperStyle(wallpaper, theme === 'dark')} onScroll={(e) => {
        const el = e.currentTarget;
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        if (el.scrollTop < 60 && hasMore && !older) void loadOlder();
      }}>
        {conv.type === 'group' && <WelcomeBanner conv={conv} />}
        <button className="e2ee-banner" onClick={() => setInfo(true)}>
          <Icon name="lock" size={14} /> Messages are end-to-end encrypted. Only people in this chat can read them. Tap to verify.
        </button>
        {older && <div className="center-fill pad"><span className="spinner" role="status" aria-label="Loading earlier messages" /></div>}
        {first && msgs.length === 0 && <Loading label="Loading messages" />}
        {!first && msgs.length === 0 && <p className="muted center-text">No messages yet. Say hello.</p>}
        {msgs.filter((m) => !m.expires_at || new Date(m.expires_at).getTime() > Date.now()).map((m) => {
          const day = fmtDay(m.created_at);
          const sep = day !== lastDay;
          lastDay = day;
          return (
            <div key={m.client_id && m.id < 0 ? m.client_id : m.id}>
              {sep && <div className="day-sep"><span>{day}</span></div>}
              <MessageBubble
                m={m}
                conv={conv}
                meId={me.id}
                quoted={m.reply_to != null ? byId.get(m.reply_to) ?? null : null}
                onReply={(x) => { setEditing(null); setReply(x); }}
                onEdit={(x) => { setReply(null); setEditing(x); }}
                onDelete={setDel}
                onRetry={(x) => x.client_id && void rt.retry(convId, x.client_id)}
                onJumpTo={jump}
                onOpenMedia={(x) => setViewId(x.id)}
                onForward={setFwd}
              />
            </div>
          );
        })}
      </div>
      <GroupAutoApprove conv={conv} />
      <Composer
        convId={convId}
        reply={reply}
        editing={editing}
        onClearReply={() => setReply(null)}
        onClearEdit={() => setEditing(null)}
        replyLabel={(m) => (m.sender_id === me.id ? 'yourself' : memberName(conv, m.sender_id))}
        people={conv.type === 'group' ? conv.members.filter((m) => m.user.id !== me.id).map((m) => ({ id: m.user.id, name: m.user.name, avatar_url: m.user.avatar_url })) : []}
      />
      {del && <ConfirmDialog title="Delete message?" body="This removes the message for everyone in the chat." confirmLabel="Delete" danger onClose={() => setDel(null)} onConfirm={() => rt.remove(del)} />}
      {info && <ChatInfo conv={conv} onClose={() => setInfo(false)} />}
      {fwd && <ForwardDialog msg={fwd} onClose={() => setFwd(null)} />}
      {viewId != null && mediaItems.length > 0 && (
        <MediaViewer
          items={mediaItems}
          index={Math.max(0, mediaItems.findIndex((x) => x.id === viewId))}
          senderName={(x) => (x.sender_id === me.id ? 'You' : memberName(conv, x.sender_id))}
          onClose={() => setViewId(null)}
          onForward={(x) => { setViewId(null); setFwd(x); }}
        />
      )}
    </section>
  );
}
