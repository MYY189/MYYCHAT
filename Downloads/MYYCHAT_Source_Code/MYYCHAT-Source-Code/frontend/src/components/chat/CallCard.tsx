import type { Conversation } from '../../api/types';
import type { DecMsg } from '../../contexts/RealtimeContext';
import { useCall } from '../../contexts/CallContext';
import { peerOf, memberName } from '../../lib/conv';
import { fmtElapsed, fmtTime } from '../../lib/util';
import { Icon } from '../Icon';

/** A call in the chat: who called, how it ended, how long it lasted, and a one-tap "Call back". */
export function CallCard({ m, conv, mine, meId }: { m: DecMsg; conv: Conversation; mine: boolean; meId: number }) {
  const call = useCall();
  const c = m.payload?.call;
  const video = !!c?.video;
  const kind = c?.kind ?? 'ended';
  const who = mine ? 'You' : memberName(conv, m.sender_id);
  const tone = kind === 'missed' ? (mine ? 'out' : 'missed') : kind === 'declined' ? 'declined' : mine ? 'out' : 'in';

  const title = kind === 'missed' ? (mine ? `No answer` : `Missed ${video ? 'video' : 'voice'} call`)
    : kind === 'declined' ? (mine ? 'Call declined' : `You declined`)
    : `${video ? 'Video' : 'Voice'} call`;
  const sub = kind === 'ended'
    ? `${mine ? 'Outgoing' : 'Incoming'}${c?.duration ? ` · ${fmtElapsed(c.duration * 1000)}` : ' · Not connected'}`
    : `${mine ? 'Outgoing' : 'Incoming'}${mine ? '' : who === 'You' ? '' : ` · ${who}`}`;

  const peer = conv.type === 'direct' ? peerOf(conv, meId) : null;
  const busy = call.call.phase !== 'idle';

  const status = kind === 'missed' ? (mine ? 'Unanswered' : 'Missed') : kind === 'declined' ? 'Declined' : c?.duration ? 'Completed' : 'Not connected';

  return (
    <div className={`call-card ${tone} ${mine ? 'mine' : 'theirs'}`} id={`m-${m.id}`} role="group" aria-label={`${title}, ${sub}`}>
      <div className="call-top">
        <span className="call-ico" aria-hidden="true">
          <Icon name={kind === 'missed' && !mine ? 'phoneMissed' : video ? 'video' : 'phone'} size={20} />
        </span>
        <div className="call-body">
          <strong>{title}</strong>
          <span className="call-sub">{sub}</span>
        </div>
        <div className="call-side">
          <time>{fmtTime(m.created_at)}</time>
          <span className="call-status">{status}</span>
        </div>
      </div>
      {peer && (
        <div className="call-actions">
          <button type="button" className="call-back" disabled={busy} onClick={() => void call.start(peer.id, peer.name, false)} aria-label={`Voice call ${peer.name}`}>
            <Icon name="phone" size={15} /> Voice call
          </button>
          <button type="button" className="call-back" disabled={busy} onClick={() => void call.start(peer.id, peer.name, true)} aria-label={`Video call ${peer.name}`}>
            <Icon name="video" size={15} /> Video call
          </button>
        </div>
      )}
    </div>
  );
}
