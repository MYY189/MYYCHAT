import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTheme } from '../contexts/ThemeContext';
import { useWallpaper, wallpaperStyle } from '../lib/wallpaper';
import { aiApi, type AiMessage } from '../api/endpoints';
import { errMessage } from '../api/client';
import { useAi } from '../contexts/AiContext';
import { useToast } from '../contexts/ToastContext';
import { fmtTime } from '../lib/util';
import { ConfirmDialog } from './ConfirmDialog';
import { Dialog } from './Dialog';
import { Loading } from './Feedback';
import { Icon } from './Icon';
import { Markdown } from './Markdown';

const SUGGESTIONS = ['Summarise this in three bullet points: ', 'Help me write a polite reply to ', 'Explain end-to-end encryption in simple words', 'Give me a 5-step plan to learn '];

function Memory({ onClose }: { onClose: () => void }) {
  const ai = useAi();
  const [memory, setMemory] = useState(ai.profile?.memory ?? '');
  const [instructions, setInstructions] = useState(ai.profile?.instructions ?? '');
  const [enabled, setEnabled] = useState(ai.profile?.memory_enabled ?? true);
  const [provider, setProvider] = useState(ai.profile?.default_provider ?? '');
  const [busy, setBusy] = useState(false);
  return (
    <Dialog title="Assistant settings" onClose={onClose} wide footer={
      <>
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" disabled={busy} onClick={async () => {
          setBusy(true);
          const ok = await ai.saveProfile({ memory, instructions, memory_enabled: enabled, default_provider: provider || null });
          setBusy(false);
          if (ok) onClose();
        }}>Save</button>
      </>
    }>
      <div className="form">
        <label className="field"><span>Default model</span>
          <select value={provider} onChange={(e) => setProvider(e.target.value)}>
            <option value="">First available</option>
            {ai.config?.providers.map((p) => <option key={p.id} value={p.id} disabled={!p.available}>{p.label}{p.available ? ` (${p.model})` : ' (not configured)'}</option>)}
          </select>
        </label>
        <label className="field"><span>How should it answer?</span>
          <textarea rows={3} maxLength={1500} value={instructions} onChange={(e) => setInstructions(e.target.value)} placeholder="e.g. Keep answers short. Explain like I am new to the topic." />
        </label>
        <label className="field"><span>Things to remember about me</span>
          <textarea rows={4} maxLength={4000} value={memory} onChange={(e) => setMemory(e.target.value)} placeholder="e.g. I study computer science and live in Lahore." />
        </label>
        <label className="switch-row"><input type="checkbox" role="switch" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} /> <span>Use this memory in answers</span></label>
        <p className="muted small">Unlike your chats with people, assistant chats are not end-to-end encrypted: the AI provider must read your messages to answer them.</p>
      </div>
    </Dialog>
  );
}

export function AiChat({ id }: { id: number }) {
  const wallpaper = useWallpaper();
  const { theme } = useTheme();
  const ai = useAi();
  const toast = useToast();
  const nav = useNavigate();
  const [msgs, setMsgs] = useState<AiMessage[] | null>(null);
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [thinking, setThinking] = useState(false);
  const [provider, setProvider] = useState('');
  const [missing, setMissing] = useState(false);
  const [settings, setSettings] = useState(false);
  const [del, setDel] = useState(false);
  const [editTitle, setEditTitle] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const ta = useRef<HTMLTextAreaElement>(null);
  const thread = ai.threads.find((t) => t.id === id);
  const avail = ai.config?.providers.filter((p) => p.available) ?? [];
  const quota = ai.config?.quota;
  const left = quota ? Math.max(0, quota.limit - quota.used) : null;

  useEffect(() => {
    let alive = true;
    setMsgs(null);
    setMissing(false);
    aiApi.thread(id).then((t) => {
      if (!alive) return;
      setMsgs(t.messages);
      setTitle(t.title);
      setProvider(t.provider ?? '');
    }).catch(() => alive && setMissing(true));
    return () => { alive = false; };
  }, [id]);

  useEffect(() => { if (thread) setTitle(thread.title); }, [thread]);
  useEffect(() => {
    if (!provider && avail.length) setProvider(ai.profile?.default_provider && avail.some((p) => p.id === ai.profile!.default_provider) ? ai.profile.default_provider : avail[0].id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [avail.length, ai.profile]);
  useLayoutEffect(() => { const el = scroller.current; if (el) el.scrollTop = el.scrollHeight; }, [msgs, thinking]);
  useEffect(() => {
    const el = ta.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [text]);

  const send = async (override?: string) => {
    const content = (override ?? text).trim();
    if (!content || thinking || !msgs) return;
    setText('');
    setThinking(true);
    const temp: AiMessage = { id: -Date.now(), thread_id: id, role: 'user', content, provider: null, model: null, created_at: new Date().toISOString() };
    setMsgs((m) => [...(m ?? []), temp]);
    try {
      const r = await aiApi.send(id, content, provider || undefined);
      setMsgs((m) => [...(m ?? []).filter((x) => x.id !== temp.id), r.user_message, r.assistant_message]);
      ai.upsertThread(r.thread);
      ai.setQuota(r.quota);
    } catch (e) {
      setMsgs((m) => (m ?? []).filter((x) => x.id !== temp.id));
      setText(content);
      toast.error(new Error(errMessage(e)));
    } finally {
      setThinking(false);
      ta.current?.focus();
    }
  };

  if (missing) return <div className="center-fill col"><p className="muted">This chat is not available.</p><button className="btn" onClick={() => nav('/ai')}>Back to AI</button></div>;
  if (!msgs) return <Loading />;

  const outOfQuota = left === 0;
  return (
    <section className="chat ai-chat" aria-label="AI chat">
      <header className="chat-head">
        <button className="icon-btn back-btn" aria-label="Back to AI chats" onClick={() => nav('/ai')}><Icon name="back" /></button>
        <span className="ai-dot"><Icon name="spark" size={18} /></span>
        {editTitle ? (
          <input className="grow ai-title-input" aria-label="Chat title" autoFocus defaultValue={title} maxLength={120}
            onBlur={(e) => { setEditTitle(false); const v = e.target.value.trim(); if (v && v !== title) void ai.renameThread(id, v); }}
            onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setEditTitle(false); }} />
        ) : (
          <button className="chat-title grow" onClick={() => setEditTitle(true)} aria-label={`${title}, rename chat`}><span className="col"><strong className="ellipsis">{title}</strong><span className="small muted">{left != null ? `${left}/${quota!.limit} left today` : ''}</span></span></button>
        )}
        {avail.length > 0 && (
          <select className="ai-model" aria-label="Model" value={provider} onChange={(e) => setProvider(e.target.value)}>
            {avail.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        )}
        <button className="icon-btn" aria-label="Assistant settings" title="Assistant settings" onClick={() => setSettings(true)}><Icon name="settings" /></button>
        <button className="icon-btn" aria-label="Delete chat" title="Delete chat" onClick={() => setDel(true)}><Icon name="trash" /></button>
      </header>

      <div className="chat-scroll" ref={scroller} style={wallpaperStyle(wallpaper, theme === 'dark')}>
        <p className="e2ee-banner static"><Icon name="info" size={14} /> Assistant chats are not end-to-end encrypted. The AI provider you pick reads your messages to answer.</p>
        {!ai.configured && (
          <div className="ai-setup" role="alert">
            <strong>No AI model is connected yet.</strong>
            <p>The server needs at least one key in its environment, then a restart: <code>ANTHROPIC_API_KEY</code> (Claude), <code>OPENAI_API_KEY</code>, <code>GEMINI_API_KEY</code>, or <code>LLAMA_BASE_URL</code> (Ollama, Groq...). See <code>.env.example</code>.</p>
          </div>
        )}
        {msgs.length === 0 && ai.configured && (
          <div className="ai-welcome">
            <span className="ai-dot big"><Icon name="spark" size={28} /></span>
            <h2>How can I help?</h2>
            <div className="ai-suggest">{SUGGESTIONS.map((s) => <button key={s} className="chip-btn" onClick={() => { setText(s); ta.current?.focus(); }}>{s.trim()}</button>)}</div>
          </div>
        )}
        {msgs.map((m) => (
          <div key={m.id} className={`msg ${m.role === 'user' ? 'mine' : 'theirs'}`}>
            <div className={`bubble ${m.role === 'assistant' ? 'ai-bubble' : ''}`}>
              {m.role === 'assistant' ? <Markdown text={m.content} /> : <p className="text">{m.content}</p>}
              <span className="meta">
                {m.role === 'assistant' && m.provider && <em>{m.provider}{m.model ? ` · ${m.model}` : ''}</em>}
                <time dateTime={m.created_at}>{fmtTime(m.created_at)}</time>
              </span>
              {m.role === 'assistant' && (
                <div className="msg-actions"><button type="button" className="icon-btn sm" aria-label="Copy answer" onClick={() => { void navigator.clipboard?.writeText(m.content); toast.success('Copied'); }}><Icon name="copy" size={16} /></button></div>
              )}
            </div>
          </div>
        ))}
        {thinking && <div className="msg theirs"><div className="bubble ai-bubble" role="status" aria-label="The assistant is thinking"><span className="dots"><i /><i /><i /></span></div></div>}
      </div>

      <div className="composer-wrap">
        {outOfQuota && <p className="ai-limit" role="status">You have used today's AI messages. They reset {quota ? fmtTime(quota.resets_at) : 'tomorrow'} UTC midnight.</p>}
        <div className="composer">
          <textarea ref={ta} rows={1} value={text} aria-label="Message the assistant" placeholder={ai.configured ? 'Ask the assistant' : 'No AI model connected'} disabled={!ai.configured || outOfQuota}
            onChange={(e) => setText(e.target.value)} maxLength={8000}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }} />
          <button className="btn btn-primary send" aria-label="Send to assistant" disabled={!text.trim() || thinking || !ai.configured || outOfQuota} onClick={() => void send()}><Icon name="send" size={18} /></button>
        </div>
      </div>

      {settings && <Memory onClose={() => setSettings(false)} />}
      {del && <ConfirmDialog title="Delete this chat?" body="This permanently deletes the conversation." confirmLabel="Delete" danger onClose={() => setDel(false)}
        onConfirm={async () => { await ai.removeThread(id); nav('/ai'); }} />}
    </section>
  );
}
