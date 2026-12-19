import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSpaces } from '../../contexts/SpacesContext';
import { Avatar } from '../Avatar';
import { Icon } from '../Icon';
import { Empty, Spinner } from '../Feedback';
import { CreateSpaceDialog, DiscoverDialog } from './SpaceDialogs';
import { fmtTime } from '../../lib/util';
import { NotificationBell, SavedPostsButton } from './Notifications';
import { VerifiedBadge } from './bits';
import type { Space } from '../../api/types';

export function SpacesPanel({ activeId }: { activeId: number | null }) {
  const sp = useSpaces();
  const nav = useNavigate();
  const [create, setCreate] = useState<null | 'community' | 'channel'>(null);
  const [discover, setDiscover] = useState(false);

  const row = (s: Space) => (
    <li key={s.id}>
      <button className={`row-item ${activeId === s.id ? 'active' : ''}`} onClick={() => nav(`/spaces/${s.id}`)} aria-current={activeId === s.id ? 'true' : undefined}>
        <Avatar name={s.name} src={s.avatar_url} id={s.id} size={44} />
        <span className="row-main">
          <span className="row-top">
            <strong className="ellipsis">{s.name}</strong>{(s as unknown as { verified?: boolean }).verified && <VerifiedBadge size={14} />}
            {s.last_post && <time className={s.unread ? 'hot' : ''}>{fmtTime(s.last_post.at)}</time>}
          </span>
          <span className="row-bot">
            <span className="ellipsis muted">{s.last_post?.text ?? (s.kind === 'channel' ? 'No posts yet' : 'No announcements yet')}</span>
            {s.unread > 0 && <b className="badge inline">{s.unread > 99 ? '99+' : s.unread}</b>}
          </span>
        </span>
      </button>
    </li>
  );
  const communities = sp.spaces.filter((s) => s.kind === 'community');
  const channels = sp.spaces.filter((s) => s.kind === 'channel');

  return (
    <div className="panel spaces-panel">
      <header className="panel-head">
        <h2>Communities</h2>
        <div className="grow" />
        <SavedPostsButton />
        <NotificationBell />
        <button className="icon-btn" aria-label="Find channels" title="Find channels" onClick={() => setDiscover(true)}><Icon name="search" /></button>
        <button className="icon-btn" aria-label="New community or channel" title="New" onClick={() => setCreate('community')}><Icon name="plus" /></button>
      </header>
      <div className="row wrap pad">
        <button className="btn btn-sm" onClick={() => setCreate('community')}><Icon name="users" size={14} /> New community</button>
        <button className="btn btn-sm" onClick={() => setCreate('channel')}><Icon name="speaker" size={14} /> New channel</button>
      </div>
      <ul className="rows" aria-label="Communities and channels">
        {!sp.loaded && <li className="center-fill"><Spinner /></li>}
        {sp.loaded && sp.spaces.length === 0 && (
          <li>
            <Empty title="Nothing here yet" action={<button className="btn btn-primary" onClick={() => setDiscover(true)}>Find channels</button>}>
              Communities and channels are one-way announcement spaces. Member lists are visible only to admins.
            </Empty>
          </li>
        )}
        {communities.length > 0 && <li className="row-sep">Communities</li>}
        {communities.map(row)}
        {channels.length > 0 && <li className="row-sep">Channels</li>}
        {channels.map(row)}
      </ul>
      {create && <CreateSpaceDialog kind={create} onKind={setCreate} onClose={() => setCreate(null)} onCreated={(s) => { setCreate(null); void sp.reload().then(() => nav(`/spaces/${s.id}`)); }} />}
      {discover && <DiscoverDialog onClose={() => setDiscover(false)} onJoined={(s) => { setDiscover(false); void sp.reload().then(() => nav(`/spaces/${s.id}`)); }} />}
    </div>
  );
}
