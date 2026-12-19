import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useRealtime } from '../contexts/RealtimeContext';
import { useMe } from '../contexts/AuthContext';
import { Avatar } from './Avatar';
import { Icon } from './Icon';
import { Empty, RowSkeleton } from './Feedback';
import { FindPeople } from './FindPeople';
import { NewGroup } from './NewGroup';
import { convAvatar, convTitle, peerOf } from '../lib/conv';
import { fmtDay, fmtTime } from '../lib/util';
import type { Conversation } from '../api/types';

function when(c: Conversation): string {
  const iso = c.last_message?.created_at ?? c.updated_at;
  const d = fmtDay(iso);
  return d === 'Today' ? fmtTime(iso) : d;
}

export function ChatList({ activeId }: { activeId: number | null }) {
  const rt = useRealtime();
  const me = useMe();
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const [archived, setArchived] = useState(false);
  const [find, setFind] = useState(false);
  const [group, setGroup] = useState(false);
  const [notif, setNotif] = useState(typeof Notification !== 'undefined' ? Notification.permission : 'denied');

  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    return rt.convs.filter((c) => c.archived === archived && (!t || convTitle(c, me.id).toLowerCase().includes(t)));
  }, [rt.convs, q, archived, me.id]);
  const archivedCount = rt.convs.filter((c) => c.archived).length;

  return (
    <div className="panel">
      <header className="panel-head">
        <h1>{archived ? 'Archived' : 'Chats'}</h1>
        <span className={`conn ${rt.socketStatus}`} title={`Connection: ${rt.socketStatus}`} role="status" aria-label={`Connection ${rt.socketStatus}`} />
        <div className="grow" />
        <button className="icon-btn" aria-label="Find people" title="Find people" onClick={() => setFind(true)}><Icon name="search" /></button>
        <button className="icon-btn" aria-label="New group" title="New group" onClick={() => setGroup(true)}><Icon name="users" /></button>
      </header>
      <div className="panel-search">
        <input type="search" placeholder="Search chats" aria-label="Search chats" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {notif === 'default' && (
        <button className="banner-btn" onClick={() => void Notification.requestPermission().then(setNotif)}>
          <Icon name="bellOff" size={16} /> Turn on desktop notifications
        </button>
      )}
      <ul className="rows" aria-label="Conversations">
        {!rt.loaded && <li><RowSkeleton /></li>}
        {rt.loaded && list.length === 0 && (
          <li>
            <Empty
              icon={archived ? 'archive' : q ? 'search' : 'chat'}
              title={archived ? 'Nothing archived' : q ? 'No matches' : 'No chats yet'}
              action={!archived && !q ? <button className="btn btn-primary" onClick={() => setFind(true)}>Find people</button> : undefined}
            >
              {!archived && !q && 'Add someone by phone number or email to start a private chat.'}
            </Empty>
          </li>
        )}
        {list.map((c) => {
          const peer = peerOf(c, me.id);
          const typing = (rt.typing[c.id] ?? []).length > 0;
          const preview = rt.previews[c.id];
          const online = peer ? rt.presence[peer.id]?.online : undefined;
          return (
            <li key={c.id}>
              <button className={`row-item ${activeId === c.id ? 'active' : ''}`} onClick={() => nav(`/chats/${c.id}`)} aria-current={activeId === c.id ? 'true' : undefined}>
                <Avatar name={convTitle(c, me.id)} src={convAvatar(c, me.id)} id={c.type === 'group' ? `g${c.id}` : peer?.id} size={46} online={peer ? !!online : undefined} />
                <span className="row-main">
                  <span className="row-top">
                    <strong className="ellipsis">{convTitle(c, me.id)}</strong>
                    <time className={c.unread_count ? 'hot' : ''}>{when(c)}</time>
                  </span>
                  <span className="row-bot">
                    <span className={`ellipsis ${typing ? 'typing-text' : 'muted'}`}>{typing ? 'typing…' : preview ?? ''}</span>
                    {c.pinned && <Icon name="pinFill" size={14} className="muted" />}
                    {c.muted && <Icon name="bellOff" size={14} className="muted" />}
                    {c.unread_count > 0 && <b className={`badge ${c.muted ? 'quiet' : ''}`} aria-label={`${c.unread_count} unread`}>{c.unread_count}</b>}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {(archivedCount > 0 || archived) && (
        <button className="banner-btn foot" onClick={() => setArchived((a) => !a)}>
          <Icon name="archive" size={16} /> {archived ? 'Back to chats' : `Archived (${archivedCount})`}
        </button>
      )}
      {find && <FindPeople onClose={() => setFind(false)} />}
      {group && <NewGroup onClose={() => setGroup(false)} />}
    </div>
  );
}
