import { useEffect, useState } from 'react';
import { useRealtime } from '../../contexts/RealtimeContext';
import { useMe } from '../../contexts/AuthContext';
import { Icon } from '../Icon';
import { liveActive, useAgentStatus } from '../../lib/liveLocation';

/** Persistent strip shown whenever I have an active live-location share. */
export function LiveShareBanner() {
  const rt = useRealtime();
  const me = useMe();
  const st = useAgentStatus();
  const [, tick] = useState(0);
  useEffect(() => { const t = window.setInterval(() => tick((x) => x + 1), 15000); return () => window.clearInterval(t); }, []);
  const mine = Object.values(rt.messages).flat().filter((m) => m.sender_id === me.id && m.id > 0 && !m.deleted && liveActive(m));
  useEffect(() => {
    document.documentElement.classList.toggle('has-live-banner', mine.length > 0);
    return () => document.documentElement.classList.remove('has-live-banner');
  }, [mine.length]);
  if (!mine.length) return null;
  const stopAll = () => { for (const m of mine) { const l = m.payload!.location!; void rt.updatePayload(m, { ...m.payload!, location: { ...l, live: { ...l.live!, stopped: true } } }); } };
  return (
    <div className={`live-banner${st.error ? ' warn' : ''}`} role="status" data-testid="live-banner">
      <Icon name="live" size={16} />
      <span className="lb-text">
        {st.error ? st.error : mine.length > 1 ? `You are sharing your live location in ${mine.length} chats` : 'You are sharing your live location'}
        <small> · only while MYYCHAT is open</small>
      </span>
      <button className="lb-stop" onClick={stopAll}>{mine.length > 1 ? 'Stop all' : 'Stop'}</button>
    </div>
  );
}
