import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAi } from '../contexts/AiContext';
import { fmtDay, fmtTime } from '../lib/util';
import { ConfirmDialog } from './ConfirmDialog';
import { Empty, Spinner } from './Feedback';
import { Icon } from './Icon';

export function AiPanel({ activeId }: { activeId: number | null }) {
  const ai = useAi();
  const nav = useNavigate();
  const [busy, setBusy] = useState(false);
  const [wipe, setWipe] = useState(false);
  const add = async () => {
    if (busy) return;
    setBusy(true);
    const t = await ai.createThread();
    setBusy(false);
    if (t) nav(`/ai/${t.id}`);
  };
  return (
    <div className="panel">
      <header className="panel-head">
        <h1>AI</h1>
        <div className="grow" />
        {ai.threads.length > 0 && <button className="icon-btn" aria-label="Delete all AI chats" title="Delete all AI chats" onClick={() => setWipe(true)}><Icon name="trash" /></button>}
        <button className="btn btn-primary" onClick={() => void add()} disabled={busy}><Icon name="plus" size={16} /> New chat</button>
      </header>
      <ul className="rows" aria-label="AI chats">
        {!ai.loaded && <li className="center-fill"><Spinner /></li>}
        {ai.loaded && ai.threads.length === 0 && (
          <li><Empty title="Ask anything" action={<button className="btn btn-primary" onClick={() => void add()}>Start a chat</button>}>Your personal assistant. Pick Claude, OpenAI, Gemini or Llama for each chat.</Empty></li>
        )}
        {ai.threads.map((t) => {
          const when = fmtDay(t.updated_at) === 'Today' ? fmtTime(t.updated_at) : fmtDay(t.updated_at);
          return (
            <li key={t.id}>
              <button className={`row-item ${activeId === t.id ? 'active' : ''}`} onClick={() => nav(`/ai/${t.id}`)} aria-current={activeId === t.id ? 'true' : undefined}>
                <span className="ai-dot"><Icon name="spark" size={18} /></span>
                <span className="row-main">
                  <span className="row-top"><strong className="ellipsis">{t.title}</strong><time>{when}</time></span>
                  <span className="row-bot"><span className="muted ellipsis">{t.provider ? t.provider : 'Default model'}</span></span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {wipe && (
        <ConfirmDialog title="Delete all AI chats?" body="This permanently deletes every conversation with the assistant." confirmLabel="Delete all" danger onClose={() => setWipe(false)}
          onConfirm={async () => { await ai.removeAll(); nav('/ai'); }} />
      )}
    </div>
  );
}
