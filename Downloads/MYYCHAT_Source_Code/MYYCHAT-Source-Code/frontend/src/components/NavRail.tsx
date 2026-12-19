import { useEffect, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { useMe } from '../contexts/AuthContext';
import { Avatar } from './Avatar';
import { Icon } from './Icon';
import { Logo } from './Feedback';
import { useCallBadge, useMissedCount } from '../lib/callsStore';
import { useNotifBadge, useUnreadNotifs } from '../lib/notifStore';

type Badge = number;
const fmt = (n: number) => (n > 99 ? '99+' : String(n));

function Item({ to, icon, label, aria, badge, badgeWord = 'unread', badgeClass }: { to: string; icon: Parameters<typeof Icon>[0]['name']; label: string; aria: string; badge?: Badge; badgeWord?: string; badgeClass?: string }) {
  return (
    <NavLink to={to} className="rail-link" aria-label={aria} title={label}>
      <span className="rail-ico"><Icon name={icon} /></span>
      <span className="rail-label">{label}</span>
      {!!badge && badge > 0 && <b className={`badge${badgeClass ? ` ${badgeClass}` : ''}`} aria-label={`${badge} ${badgeWord}`}>{fmt(badge)}</b>}
    </NavLink>
  );
}

/** Primary navigation.
 *  Desktop: a sidebar that can be widened (icons + names) or collapsed (icons only; remembered).
 *  Tablet: slim icon rail. Phone: bottom tab bar with five main tabs and a "More" sheet for the rest. */
export function NavRail({ chatsUnread, spacesUnread, wide, onToggleWide }: { chatsUnread: number; spacesUnread: number; wide: boolean; onToggleWide: () => void }) {
  const me = useMe();
  const loc = useLocation();
  const [more, setMore] = useState(false);
  useCallBadge();
  const missed = useMissedCount();
  useNotifBadge();
  const notifs = useUnreadNotifs();
  useEffect(() => setMore(false), [loc.pathname]);
  useEffect(() => {
    if (!more) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && setMore(false);
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [more]);
  const moreActive = ['/contacts', '/calls', '/notifications', '/notes', '/settings'].some((p) => loc.pathname.startsWith(p));

  return (
    <nav className={`rail ${more ? 'more-open' : ''}`} aria-label="Primary">
      <div className="rail-brand">
        <Logo size={34} label="MYYCHAT" />
        <span className="rail-word">MYYCHAT</span>
      </div>
      <span className="rail-cap" aria-hidden="true">Menu</span>
      <Item to="/chats" icon="chat" label="Chats" aria="Chats" badge={chatsUnread} />
      <Item to="/spaces" icon="speaker" label="Groups" aria="Communities" badge={spacesUnread} />
      <Item to="/feed" icon="heart" label="Feed" aria="Social feed" />
      <Item to="/meetings" icon="video" label="Meetings" aria="Meetings" />
      <Item to="/ai" icon="spark" label="AI" aria="AI assistant" />
      <button type="button" className={`rail-link rail-more-btn ${moreActive || more ? 'active' : ''}`} aria-label="More" aria-expanded={more} aria-controls="rail-more" onClick={() => setMore((v) => !v)}>
        <span className="rail-ico"><Icon name={more ? 'close' : 'more'} /></span>
        <span className="rail-label">More</span>
        {missed > 0 && !more && <b className="badge badge-missed" aria-label={`${missed} missed calls`}>{fmt(missed)}</b>}
        {missed === 0 && notifs > 0 && !more && <b className="badge badge-notif" aria-label={`${notifs} unread notifications`}>{fmt(notifs)}</b>}
      </button>
      {more && <button type="button" className="rail-scrim" aria-label="Close menu" onClick={() => setMore(false)} />}
      <div className="rail-more" id="rail-more">
        <span className="rail-sep" aria-hidden="true" />
        <span className="rail-cap rail-cap-2" aria-hidden="true">Tools</span>
        <Item to="/contacts" icon="users" label="Contacts" aria="Contacts" />
        <Item to="/calls" icon="phone" label="Calls" aria={missed ? `Calls, ${missed} missed` : 'Calls'} badge={missed} badgeWord="missed" badgeClass="badge-missed" />
        <Item to="/notifications" icon="bell" label="Notifications" aria={notifs ? `Notifications, ${notifs} unread` : 'Notifications'} badge={notifs} badgeClass="badge-notif" />
        <Item to="/notes" icon="note" label="Notes" aria="Notes" />
        <NavLink to="/settings" className="rail-link rail-me" aria-label="Settings and profile" title="Settings">
          <span className="rail-ico"><Avatar name={me.name} src={me.avatar_url} id={me.id} size={28} /></span>
          <span className="rail-label">Settings<small className="rail-sub">{me.name}</small></span>
        </NavLink>
      </div>
      <button type="button" className="rail-collapse" aria-label={wide ? 'Collapse sidebar' : 'Expand sidebar'} aria-pressed={wide} onClick={onToggleWide}>
        <Icon name="back" />
      </button>
    </nav>
  );
}
