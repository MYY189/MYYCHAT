import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Conversation, Message, MsgType } from '../api/types';
import type { ClientFrame, ServerFrame } from '../ws/types';
import { createMainSocket, type MainSocket } from '../ws/main';
import type { SocketStatus } from '../ws/reconnecting';
import { msgApi, convApi, type SendBody } from '../api/endpoints';
import { errMessage } from '../api/client';
import { useAuth } from './AuthContext';
import { useKeys } from './KeyContext';
import { useToast } from './ToastContext';
import { decryptMsg, encryptFor, previewOf, type Payload } from '../lib/e2ee';
import { newGroupKey, wrapGroupKey, type Wrapped } from '../lib/crypto';
import { getIdentity, getPeerPublic, cacheGroupKey } from '../lib/e2ee';
import { uuid } from '../lib/util';

export interface DecMsg extends Message {
  payload: Payload | null;
  failed: boolean;
  pending?: 'sending' | 'failed';
}
export interface Presence {
  online: boolean;
  last_seen: string | null;
}
export interface SendOptions {
  payload: Payload;
  msgType: MsgType;
  attachmentId?: number | null;
  replyTo?: number | null;
  poll?: { option_count: number; multiple: boolean; closes_at: string | null };
}

interface RealtimeApi {
  convs: Conversation[];
  loaded: boolean;
  messages: Record<number, DecMsg[]>;
  hasMore: Record<number, boolean>;
  previews: Record<number, string>;
  presence: Record<number, Presence>;
  typing: Record<number, number[]>;
  socketStatus: SocketStatus;
  activeId: number | null;
  setActive: (id: number | null) => void;
  totalUnread: number;
  loadMessages: (convId: number, older?: boolean) => Promise<void>;
  send: (convId: number, o: SendOptions) => Promise<void>;
  retry: (convId: number, clientId: string) => Promise<void>;
  edit: (m: DecMsg, text: string) => Promise<void>;
  updatePayload: (m: DecMsg, payload: Payload) => Promise<boolean>;
  react: (m: DecMsg, emoji: string | null) => Promise<void>;
  vote: (m: DecMsg, options: number[]) => Promise<void>;
  closePoll: (m: DecMsg) => Promise<void>;
  remove: (m: DecMsg) => Promise<void>;
  setTyping: (convId: number, on: boolean) => void;
  markRead: (convId: number) => void;
  openDirect: (userId: number) => Promise<Conversation>;
  createGroup: (name: string, memberIds: number[]) => Promise<Conversation>;
  updateConv: (c: Conversation) => void;
  removeConv: (id: number) => void;
  clearChat: (id: number) => Promise<void>;
  patchConv: (id: number, b: { name?: string; muted?: boolean; pinned?: boolean; archived?: boolean }) => Promise<void>;
  sendFrame: (f: ClientFrame) => boolean;
  subscribe: (fn: (f: ServerFrame) => void) => () => void;
  convFor: (id: number) => Conversation | undefined;
  directWith: (userId: number) => Conversation | undefined;
}
const Ctx = createContext<RealtimeApi | null>(null);

function sortConvs(list: Conversation[]): Conversation[] {
  const ts = (c: Conversation) => new Date(c.last_message?.created_at ?? c.updated_at).getTime();
  return [...list].sort((a, b) => Number(b.pinned) - Number(a.pinned) || ts(b) - ts(a));
}

export function RealtimeProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const keys = useKeys();
  const toast = useToast();
  const meId = user?.id ?? 0;
  const ready = !!user && keys.state === 'ready';

  const [convs, setConvs] = useState<Conversation[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [messages, setMessages] = useState<Record<number, DecMsg[]>>({});
  const [hasMore, setHasMore] = useState<Record<number, boolean>>({});
  const [previews, setPreviews] = useState<Record<number, string>>({});
  const [presence, setPresence] = useState<Record<number, Presence>>({});
  const [typing, setTypingState] = useState<Record<number, number[]>>({});
  const [socketStatus, setSocketStatus] = useState<SocketStatus>('closed');
  const socketStatusRef = useRef<SocketStatus>('closed');
  socketStatusRef.current = socketStatus;
  const [activeId, setActiveId] = useState<number | null>(null);

  const convsRef = useRef<Conversation[]>([]);
  convsRef.current = convs;
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const activeRef = useRef<number | null>(null);
  activeRef.current = activeId;
  const socketRef = useRef<MainSocket | null>(null);
  const subs = useRef(new Set<(f: ServerFrame) => void>());
  const typingTimers = useRef(new Map<string, number>());
  const lastReadSent = useRef(new Map<number, number>());
  const lastTypingSent = useRef(new Map<number, number>());
  const pendingTimers = useRef(new Map<string, number>());

  const convFor = useCallback((id: number) => convsRef.current.find((c) => c.id === id), []);

  /* ---------- decrypting ---------- */
  const decryptOne = useCallback(
    async (conv: Conversation, m: Message): Promise<DecMsg> => {
      if (m.deleted) return { ...m, payload: null, failed: false };
      try {
        return { ...m, payload: await decryptMsg(conv, meId, m), failed: false };
      } catch {
        return { ...m, payload: null, failed: true };
      }
    },
    [meId],
  );

  const setPreview = useCallback((convId: number, d: DecMsg | null) => {
    setPreviews((p) => ({ ...p, [convId]: d ? previewOf(d.payload, d.type, d.failed, d.deleted) : '' }));
  }, []);

  const upsert = useCallback((convId: number, d: DecMsg) => {
    setMessages((all) => {
      const list = all[convId] ?? [];
      let idx = list.findIndex((x) => x.id === d.id);
      if (idx < 0 && d.client_id) idx = list.findIndex((x) => x.client_id === d.client_id && x.id < 0);
      const next = [...list];
      if (idx >= 0) next[idx] = d;
      else next.push(d);
      next.sort((a, b) => (a.id < 0 ? 1e15 - a.id : a.id) - (b.id < 0 ? 1e15 - b.id : b.id));
      return { ...all, [convId]: next };
    });
  }, []);

  /* ---------- conversations ---------- */
  const applyConvUpdate = useCallback((c: Conversation) => {
    setConvs((list) => {
      const exists = list.some((x) => x.id === c.id);
      return sortConvs(exists ? list.map((x) => (x.id === c.id ? c : x)) : [...list, c]);
    });
  }, []);

  const hydratePreview = useCallback(
    async (c: Conversation) => {
      if (!c.last_message) return setPreviews((p) => ({ ...p, [c.id]: '' }));
      const d = await decryptOne(c, c.last_message);
      setPreview(c.id, d);
    },
    [decryptOne, setPreview],
  );

  const updateConv = useCallback(
    (c: Conversation) => {
      applyConvUpdate(c);
      void hydratePreview(c);
    },
    [applyConvUpdate, hydratePreview],
  );

  const markRead = useCallback((convId: number) => {
    const list = messagesRef.current[convId] ?? [];
    let latest = 0;
    for (const m of list) if (m.id > 0 && m.sender_id !== meId && m.id > latest) latest = m.id;
    setConvs((cs) => cs.map((c) => (c.id === convId && c.unread_count ? { ...c, unread_count: 0 } : c)));
    if (!latest || (lastReadSent.current.get(convId) ?? 0) >= latest) return;
    lastReadSent.current.set(convId, latest);
    const ok = socketRef.current?.send({ type: 'message.read', conversation_id: convId, message_id: latest });
    if (!ok) void convApi.read(convId, latest).catch(() => {});
  }, [meId]);

  const notify = useCallback(
    (conv: Conversation, d: DecMsg) => {
      if (conv.muted || typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
      if (!document.hidden && activeRef.current === conv.id) return;
      const sender = conv.members.find((m) => m.user.id === d.sender_id)?.user.name ?? 'New message';
      try {
        new Notification(conv.type === 'group' ? `${conv.name ?? 'Group'} · ${sender}` : sender, {
          body: previewOf(d.payload, d.type, d.failed, d.deleted),
          tag: `conv-${conv.id}`,
        });
      } catch {
        /* notifications unsupported in this context */
      }
    },
    [],
  );

  /* ---------- socket frame handling ---------- */
  const handleFrame = useCallback(
    async (f: ServerFrame) => {
      subs.current.forEach((fn) => fn(f));
      switch (f.type) {
        case 'message.new': {
          const m = f.message;
          let conv = convsRef.current.find((c) => c.id === m.conversation_id);
          if (!conv) {
            try {
              conv = await convApi.get(m.conversation_id);
              applyConvUpdate(conv);
            } catch {
              return;
            }
          }
          const d = await decryptOne(conv, m);
          upsert(conv.id, d);
          setPreview(conv.id, d);
          const mine = m.sender_id === meId;
          setConvs((cs) =>
            sortConvs(
              cs.map((c) =>
                c.id === conv!.id
                  ? { ...c, last_message: m, unread_count: mine || (activeRef.current === c.id && !document.hidden) ? c.unread_count : c.unread_count + 1 }
                  : c,
              ),
            ),
          );
          if (!mine) {
            notify(conv, d);
            if (activeRef.current === conv.id && !document.hidden) window.setTimeout(() => markRead(conv!.id), 50);
          }
          break;
        }
        case 'message.ack': {
          const conv = convsRef.current.find((c) => c.id === f.message.conversation_id);
          const t = pendingTimers.current.get(f.client_id);
          if (t) window.clearTimeout(t);
          pendingTimers.current.delete(f.client_id);
          if (!conv) return;
          const existing = (messagesRef.current[conv.id] ?? []).find((x) => x.client_id === f.client_id);
          const d: DecMsg = existing ? { ...f.message, payload: existing.payload, failed: false } : await decryptOne(conv, f.message);
          upsert(conv.id, { ...d, pending: undefined });
          setConvs((cs) => sortConvs(cs.map((c) => (c.id === conv.id ? { ...c, last_message: f.message } : c))));
          break;
        }
        case 'message.status':
          setConvs((cs) =>
            cs.map((c) =>
              c.id !== f.conversation_id
                ? c
                : {
                    ...c,
                    members: c.members.map((m) =>
                      m.user.id === f.user_id
                        ? {
                            ...m,
                            last_delivered_message_id: f.last_delivered_message_id ?? m.last_delivered_message_id,
                            last_read_message_id: f.last_read_message_id ?? m.last_read_message_id,
                          }
                        : m,
                    ),
                  },
            ),
          );
          break;
        case 'message.deleted':
          setMessages((all) => ({
            ...all,
            [f.conversation_id]: (all[f.conversation_id] ?? []).map((m) => (m.id === f.message_id ? { ...m, deleted: true, ciphertext: '', payload: null } : m)),
          }));
          setConvs((cs) => cs.map((c) => (c.id === f.conversation_id && c.last_message?.id === f.message_id ? { ...c, last_message: { ...c.last_message, deleted: true, ciphertext: '' } } : c)));
          setPreviews((p) => {
            const c = convsRef.current.find((x) => x.id === f.conversation_id);
            return c?.last_message?.id === f.message_id ? { ...p, [f.conversation_id]: 'This message was deleted' } : p;
          });
          break;
        case 'message.edited': {
          const conv = convsRef.current.find((c) => c.id === f.message.conversation_id);
          if (!conv) return;
          const d = await decryptOne(conv, f.message);
          upsert(conv.id, d);
          if (conv.last_message?.id === d.id) {
            setPreview(conv.id, d);
            setConvs((cs) => cs.map((c) => (c.id === conv.id ? { ...c, last_message: f.message } : c)));
          }
          break;
        }
        case 'reaction.updated':
          setMessages((all) => ({ ...all, [f.conversation_id]: (all[f.conversation_id] ?? []).map((x) => (x.id === f.message_id ? { ...x, reactions: f.reactions } : x)) }));
          break;
        case 'poll.updated':
          setMessages((all) => ({
            ...all,
            [f.conversation_id]: (all[f.conversation_id] ?? []).map((x) => (x.id === f.message_id ? { ...x, poll: { ...f.poll, my_votes: x.poll?.my_votes ?? [] } } : x)),
          }));
          break;
        case 'conversation.updated':
          updateConv(f.conversation);
          break;
        case 'typing': {
          if (f.user_id === meId) return;
          const k = `${f.conversation_id}:${f.user_id}`;
          const old = typingTimers.current.get(k);
          if (old) window.clearTimeout(old);
          const clear = () =>
            setTypingState((t) => ({ ...t, [f.conversation_id]: (t[f.conversation_id] ?? []).filter((u) => u !== f.user_id) }));
          if (f.is_typing) {
            setTypingState((t) => ({ ...t, [f.conversation_id]: Array.from(new Set([...(t[f.conversation_id] ?? []), f.user_id])) }));
            typingTimers.current.set(k, window.setTimeout(clear, 5000));
          } else clear();
          break;
        }
        case 'presence':
          setPresence((p) => ({ ...p, [f.user_id]: { online: f.online, last_seen: f.last_seen } }));
          break;
        case 'error':
          toast.error(new Error(f.detail));
          break;
        default:
          break;
      }
    },
    [applyConvUpdate, decryptOne, markRead, meId, notify, setPreview, toast, updateConv, upsert],
  );
  const handleRef = useRef(handleFrame);
  handleRef.current = handleFrame;

  /* ---------- lifecycle ---------- */
  useEffect(() => {
    if (!ready) return;
    let alive = true;
    const load = async () => {
      try {
        const list = await convApi.list();
        if (!alive) return;
        setConvs(sortConvs(list));
        setLoaded(true);
        list.forEach((c) => void hydratePreview(c));
      } catch (e) {
        if (alive) toast.error(e);
      }
    };
    void load();
    const sock = createMainSocket();
    socketRef.current = sock;
    sock.onFrame = (f) => void handleRef.current(f);
    let first = true;
    sock.onStatus = (s) => {
      setSocketStatus(s);
      if (s === 'open') {
        if (!first) void load(); // resync after reconnect
        first = false;
      }
    };
    sock.start();
    return () => {
      alive = false;
      sock.stop();
      socketRef.current = null;
      setConvs([]);
      setMessages({});
      setHasMore({});
      setPreviews({});
      setPresence({});
      setTypingState({});
      setLoaded(false);
      setActiveId(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  /* ---------- fallback: no live socket (for example PythonAnywhere has no WebSockets) -> ask the server every 12 s ---------- */
  useEffect(() => {
    if (!ready || !loaded) return;
    let busy = false;
    let alive = true;
    const tick = async () => {
      if (busy || !navigator.onLine || socketStatusRef.current === 'open') return;
      busy = true;
      try {
        const list = await convApi.list();
        for (const c of list) {
          if (!alive) return;
          const cur = convsRef.current.find((x) => x.id === c.id);
          const knownId = cur?.last_message?.id ?? 0;
          const newId = c.last_message?.id ?? 0;
          if (newId <= knownId) continue;
          if (!cur) { await handleRef.current({ type: 'message.new', message: c.last_message! } as ServerFrame); continue; }
          const page = await convApi.messages(c.id, undefined, 30);
          for (const m of page.results.filter((x) => x.id > knownId).sort((a, b) => a.id - b.id)) await handleRef.current({ type: 'message.new', message: m } as ServerFrame);
        }
      } catch { /* try again on the next round */ } finally { busy = false; }
    };
    const t = window.setInterval(() => void tick(), 12000);
    const onVis = () => { if (!document.hidden) void tick(); };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('online', onVis);
    return () => { alive = false; window.clearInterval(t); document.removeEventListener('visibilitychange', onVis); window.removeEventListener('online', onVis); };
  }, [ready, loaded]);

  useEffect(() => {
    const onVis = () => {
      if (!document.hidden && activeRef.current) markRead(activeRef.current);
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [markRead]);

  /* ---------- actions ---------- */
  const loadMessages = useCallback(
    async (convId: number, older = false) => {
      const conv = convsRef.current.find((c) => c.id === convId);
      if (!conv) return;
      const existing = messagesRef.current[convId] ?? [];
      const before = older ? existing.find((m) => m.id > 0)?.id : undefined;
      if (older && !before) return;
      const page = await convApi.messages(convId, before);
      const dec = await Promise.all(page.results.map((m) => decryptOne(conv, m)));
      setMessages((all) => {
        const cur = all[convId] ?? [];
        const have = new Set(cur.map((m) => m.id));
        const merged = [...dec.filter((m) => !have.has(m.id)), ...cur];
        merged.sort((a, b) => (a.id < 0 ? 1e15 - a.id : a.id) - (b.id < 0 ? 1e15 - b.id : b.id));
        return { ...all, [convId]: merged };
      });
      setHasMore((h) => ({ ...h, [convId]: page.has_more }));
    },
    [decryptOne],
  );

  const deliver = useCallback(
    async (convId: number, body: SendBody) => {
      const viaWs = socketRef.current?.send({ type: 'message.send', ...body, conversation_id: convId });
      if (viaWs) {
        const t = window.setTimeout(() => {
          setMessages((all) => ({
            ...all,
            [convId]: (all[convId] ?? []).map((m) => (m.client_id === body.client_id && m.pending === 'sending' ? { ...m, pending: 'failed' } : m)),
          }));
        }, 15000);
        pendingTimers.current.set(body.client_id, t);
        return;
      }
      const { conversation_id: _omit, ...rest } = body;
      void _omit;
      try {
        const m = await convApi.send(convId, rest);
        const conv = convsRef.current.find((c) => c.id === convId);
        const existing = (messagesRef.current[convId] ?? []).find((x) => x.client_id === body.client_id);
        const d: DecMsg = existing && conv ? { ...m, payload: existing.payload, failed: false } : { ...m, payload: null, failed: true };
        upsert(convId, d);
        setConvs((cs) => sortConvs(cs.map((c) => (c.id === convId ? { ...c, last_message: m } : c))));
      } catch (e) {
        setMessages((all) => ({
          ...all,
          [convId]: (all[convId] ?? []).map((m) => (m.client_id === body.client_id ? { ...m, pending: 'failed' } : m)),
        }));
        toast.error(e);
      }
    },
    [toast, upsert],
  );

  const bodies = useRef(new Map<string, SendBody>());
  const counter = useRef(0);

  const send = useCallback(
    async (convId: number, o: SendOptions) => {
      const conv = convsRef.current.find((c) => c.id === convId);
      if (!conv) return;
      try {
        const sealed = await encryptFor(conv, meId, o.payload);
        const client_id = uuid();
        const body: SendBody = {
          conversation_id: convId,
          msg_type: o.msgType,
          ciphertext: sealed.ciphertext,
          nonce: sealed.nonce,
          key_version: sealed.key_version,
          attachment_id: o.attachmentId ?? null,
          reply_to: o.replyTo ?? null,
          client_id,
          ...(o.poll ? { poll: o.poll } : {}),
        };
        bodies.current.set(client_id, body);
        const now = new Date().toISOString();
        const optimistic: DecMsg = {
          id: -(++counter.current),
          conversation_id: convId,
          sender_id: meId,
          type: o.msgType,
          ciphertext: sealed.ciphertext,
          nonce: sealed.nonce,
          key_version: sealed.key_version,
          attachment: o.attachmentId ? { id: o.attachmentId, url: '', size: o.payload.attachment?.size ?? 0, mime: 'application/octet-stream' } : null,
          reply_to: o.replyTo ?? null,
          client_id,
          created_at: now,
          edited_at: null,
          deleted: false,
          payload: o.payload,
          failed: false,
          pending: 'sending',
        };
        upsert(convId, optimistic);
        setPreview(convId, optimistic);
        await deliver(convId, body);
      } catch (e) {
        toast.error(e);
      }
    },
    [deliver, meId, setPreview, toast, upsert],
  );

  const retry = useCallback(
    async (convId: number, clientId: string) => {
      const body = bodies.current.get(clientId);
      if (!body) return;
      setMessages((all) => ({ ...all, [convId]: (all[convId] ?? []).map((m) => (m.client_id === clientId ? { ...m, pending: 'sending' } : m)) }));
      // REST fallback for retries so a dead ack never causes a second ws send
      const { conversation_id: _o, ...rest } = body;
      void _o;
      try {
        const m = await convApi.send(convId, rest);
        const existing = (messagesRef.current[convId] ?? []).find((x) => x.client_id === clientId);
        upsert(convId, { ...m, payload: existing?.payload ?? null, failed: !existing?.payload });
      } catch (e) {
        setMessages((all) => ({ ...all, [convId]: (all[convId] ?? []).map((m) => (m.client_id === clientId ? { ...m, pending: 'failed' } : m)) }));
        toast.error(e);
      }
    },
    [toast, upsert],
  );

  const edit = useCallback(
    async (m: DecMsg, text: string) => {
      const conv = convsRef.current.find((c) => c.id === m.conversation_id);
      if (!conv) return;
      try {
        const payload: Payload = { ...(m.payload ?? {}), text };
        // Edits reuse the message's own key version for groups; direct uses the pairwise key.
        const sealed = await encryptFor({ ...conv, key_version: m.key_version }, meId, payload);
        const res = await convApi.editMessage(m.id, sealed.ciphertext, sealed.nonce);
        upsert(conv.id, { ...res, payload, failed: false });
      } catch (e) {
        toast.error(e);
      }
    },
    [meId, toast, upsert],
  );

  const updatePayload = useCallback(
    async (m: DecMsg, payload: Payload): Promise<boolean> => {
      const conv = convsRef.current.find((c) => c.id === m.conversation_id);
      if (!conv || m.id < 0) return false;
      try {
        const sealed = await encryptFor({ ...conv, key_version: m.key_version }, meId, payload);
        const res = await convApi.editMessage(m.id, sealed.ciphertext, sealed.nonce, !!payload.location?.live);
        upsert(conv.id, { ...m, ...res, payload, failed: false });
        return true;
      } catch {
        return false;
      }
    },
    [meId, upsert],
  );

  const react = useCallback(
    async (m: DecMsg, emoji: string | null) => {
      try {
        const r = await msgApi.react(m.id, emoji);
        setMessages((all) => ({ ...all, [m.conversation_id]: (all[m.conversation_id] ?? []).map((x) => (x.id === m.id ? { ...x, reactions: r.reactions } : x)) }));
      } catch (e) {
        toast.error(e);
      }
    },
    [toast],
  );

  const vote = useCallback(
    async (m: DecMsg, options: number[]) => {
      try {
        const poll = await msgApi.vote(m.id, options);
        setMessages((all) => ({ ...all, [m.conversation_id]: (all[m.conversation_id] ?? []).map((x) => (x.id === m.id ? { ...x, poll } : x)) }));
      } catch (e) {
        toast.error(e);
      }
    },
    [toast],
  );

  const closePoll = useCallback(
    async (m: DecMsg) => {
      try {
        const poll = await msgApi.closePoll(m.id);
        setMessages((all) => ({ ...all, [m.conversation_id]: (all[m.conversation_id] ?? []).map((x) => (x.id === m.id ? { ...x, poll } : x)) }));
      } catch (e) {
        toast.error(e);
      }
    },
    [toast],
  );

  const remove = useCallback(
    async (m: DecMsg) => {
      try {
        await convApi.deleteMessage(m.id);
        setMessages((all) => ({
          ...all,
          [m.conversation_id]: (all[m.conversation_id] ?? []).map((x) => (x.id === m.id ? { ...x, deleted: true, ciphertext: '', payload: null } : x)),
        }));
      } catch (e) {
        toast.error(e);
      }
    },
    [toast],
  );

  const setTyping = useCallback((convId: number, on: boolean) => {
    const now = Date.now();
    if (on && now - (lastTypingSent.current.get(convId) ?? 0) < 2500) return;
    lastTypingSent.current.set(convId, on ? now : 0);
    socketRef.current?.send({ type: 'typing', conversation_id: convId, is_typing: on });
  }, []);

  const openDirect = useCallback(
    async (userId: number) => {
      const c = await convApi.direct(userId);
      updateConv(c);
      return c;
    },
    [updateConv],
  );

  const createGroup = useCallback(
    async (name: string, memberIds: number[]) => {
      const id = getIdentity();
      if (!id) throw new Error('Encryption key unavailable');
      const gk = newGroupKey();
      const wrapped: Record<string, Wrapped> = {};
      wrapped[String(meId)] = wrapGroupKey(gk, id.publicKey, id.secretKey, id.publicKey);
      for (const uid of memberIds) {
        if (uid === meId) continue;
        wrapped[String(uid)] = wrapGroupKey(gk, await getPeerPublic(uid), id.secretKey, id.publicKey);
      }
      const c = await convApi.group(name, memberIds.filter((u) => u !== meId), wrapped);
      cacheGroupKey(c.id, 1, gk);
      updateConv(c);
      return c;
    },
    [meId, updateConv],
  );

  const patchConv = useCallback(
    async (id: number, b: { name?: string; muted?: boolean; pinned?: boolean; archived?: boolean }) => {
      try {
        const c = await convApi.patch(id, b);
        applyConvUpdate(c);
      } catch (e) {
        toast.error(new Error(errMessage(e)));
      }
    },
    [applyConvUpdate, toast],
  );

  const clearChat = useCallback(async (id: number) => {
    await convApi.clear(id);
    setMessages((all) => ({ ...all, [id]: [] }));
    setHasMore((h) => ({ ...h, [id]: false }));
    setPreviews((p) => ({ ...p, [id]: '' }));
    setConvs((cs) => cs.map((c) => (c.id === id ? { ...c, last_message: null, unread_count: 0 } : c)));
  }, []);

  const removeConv = useCallback((id: number) => {
    setConvs((cs) => cs.filter((c) => c.id !== id));
  }, []);

  const sendFrame = useCallback((f: ClientFrame) => socketRef.current?.send(f) ?? false, []);
  const subscribe = useCallback((fn: (f: ServerFrame) => void) => {
    subs.current.add(fn);
    return () => {
      subs.current.delete(fn);
    };
  }, []);
  const directWith = useCallback(
    (userId: number) => convsRef.current.find((c) => c.type === 'direct' && c.members.some((m) => m.user.id === userId)),
    [],
  );

  const totalUnread = useMemo(() => convs.reduce((n, c) => n + (c.muted || c.archived ? 0 : c.unread_count), 0), [convs]);

  const value = useMemo<RealtimeApi>(
    () => ({
      convs, loaded, messages, hasMore, previews, presence, typing, socketStatus, activeId, setActive: setActiveId, totalUnread,
      loadMessages, send, retry, edit, remove, updatePayload, react, vote, closePoll, setTyping, markRead, openDirect, createGroup, updateConv, removeConv, patchConv, clearChat,
      sendFrame, subscribe, convFor, directWith,
    }),
    [convs, loaded, messages, hasMore, previews, presence, typing, socketStatus, activeId, totalUnread, loadMessages, send, retry, edit, remove, updatePayload, react, vote, closePoll, setTyping, markRead, openDirect, createGroup, updateConv, removeConv, patchConv, clearChat, sendFrame, subscribe, convFor, directWith],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useRealtime(): RealtimeApi {
  const c = useContext(Ctx);
  if (!c) throw new Error('RealtimeProvider missing');
  return c;
}
