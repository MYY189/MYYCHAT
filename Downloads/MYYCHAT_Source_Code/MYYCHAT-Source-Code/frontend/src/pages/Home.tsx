import { lazy, Suspense, useEffect, useState } from 'react';
import { NavLink, useNavigate, useParams } from 'react-router-dom';
import { useRealtime } from '../contexts/RealtimeContext';
import { useMe } from '../contexts/AuthContext';
import { NavRail } from '../components/NavRail';
import { Logo, Empty } from '../components/Feedback';
import { ChatList } from '../components/ChatList';
import { ChatPane } from '../components/chat/ChatPane';
import { ContactsPanel } from '../components/ContactsPanel';
const MeetingsPanel = lazy(() => import('../components/MeetingsPanel').then((m) => ({ default: m.MeetingsPanel })));
const CallsPanel = lazy(() => import('../components/CallsPanel').then((m) => ({ default: m.CallsPanel })));
const NotificationsPage = lazy(() => import('../components/NotificationsPage').then((m) => ({ default: m.NotificationsPage })));
const NotesPanel = lazy(() => import('../components/NotesPanel').then((m) => ({ default: m.NotesPanel })));
const NoteEditor = lazy(() => import('../components/NoteEditor').then((m) => ({ default: m.NoteEditor })));
const AiPanel = lazy(() => import('../components/AiPanel').then((m) => ({ default: m.AiPanel })));
const AiChat = lazy(() => import('../components/AiChat').then((m) => ({ default: m.AiChat })));
const SpacesPanel = lazy(() => import('../components/spaces/SpacesPanel').then((m) => ({ default: m.SpacesPanel })));
const SpaceView = lazy(() => import('../components/spaces/SpaceView').then((m) => ({ default: m.SpaceView })));
import { useSpaces } from '../contexts/SpacesContext';
const SocialMain = lazy(() => import('../components/social/SocialMain').then((m) => ({ default: m.SocialMain })));
const SocialSide = lazy(() => import('../components/social/SocialSide').then((m) => ({ default: m.SocialSide })));

export function Home({ tab }: { tab: 'chats' | 'contacts' | 'calls' | 'meetings' | 'notes' | 'ai' | 'spaces' | 'feed' | 'notifications' }) {
  const me = useMe();
  const rt = useRealtime();
  const spaces = useSpaces();
  const [wide, setWide] = useState(() => {
    try { return localStorage.getItem('myy.navWide') !== '0'; } catch { return true; }
  });
  const toggleWide = () => setWide((w) => {
    try { localStorage.setItem('myy.navWide', w ? '0' : '1'); } catch { /* private mode */ }
    return !w;
  });
  const nav = useNavigate();
  const params = useParams();
  const convId = params.id ? Number(params.id) : null;

  useEffect(() => {
    if (!('Notification' in window)) return;
    document.title = rt.totalUnread ? `(${rt.totalUnread}) MYYCHAT` : 'MYYCHAT';
    return () => {
      document.title = 'MYYCHAT';
    };
  }, [rt.totalUnread]);

  const open = (tab === 'chats' || tab === 'notes' || tab === 'ai' || tab === 'spaces') && convId != null;

  return (
    <div className={`shell ${open ? 'has-chat' : ''} ${tab === 'feed' ? 'is-feed' : ''} ${tab === 'notifications' ? 'is-notif' : ''} ${wide ? 'nav-wide' : ''}`}>
      <Suspense fallback={null}>
      <NavRail chatsUnread={rt.totalUnread} spacesUnread={spaces.totalUnread} wide={wide} onToggleWide={toggleWide} />
      <aside className="list-pane">
        {tab === 'chats' && <ChatList activeId={convId} />}
        {tab === 'contacts' && <ContactsPanel />}
        {tab === 'meetings' && <MeetingsPanel />}
        {tab === 'calls' && <CallsPanel />}
        {tab === 'notes' && <NotesPanel activeId={convId} />}
        {tab === 'ai' && <AiPanel activeId={convId} />}
        {tab === 'spaces' && <SpacesPanel activeId={convId} />}
        {tab === 'feed' && <SocialSide />}
      </aside>
      <main className="main-pane">
        {tab === 'notifications' ? (
          <NotificationsPage />
        ) : tab === 'feed' ? (
          <SocialMain />
        ) : open && convId != null && tab === 'spaces' ? (
          <SpaceView key={convId} id={convId} />
        ) : open && convId != null && tab === 'ai' ? (
          <AiChat key={convId} id={convId} />
        ) : open && convId != null && tab === 'notes' ? (
          <NoteEditor key={convId} id={convId} />
        ) : open && convId != null ? (
          <ChatPane key={convId} convId={convId} onBack={() => nav('/chats')} />
        ) : (
          <div className="welcome">
            <Logo size={64} />
            <Empty title={tab === 'spaces' ? 'Communities and channels' : tab === 'ai' ? 'Your AI assistant' : tab === 'notes' ? 'Your private notes' : tab === 'meetings' ? 'Meet with anyone' : tab === 'calls' ? 'Your call history' : tab === 'contacts' ? 'Your people' : 'Select a conversation'}>
              {tab === 'spaces'
                ? 'Admins post announcements, everyone else reads and reacts. Member lists are visible only to admins.'
                : tab === 'ai'
                ? 'Ask questions, draft messages and get things explained. Choose Claude, OpenAI, Gemini or Llama for each chat.'
                : tab === 'notes'
                ? 'Write notes that only you can read. Create, edit, pin and delete them. They are encrypted before they leave this device.'
                : tab === 'calls'
                ? 'Missed, declined and answered calls with how long they lasted. Tap one to call back or send a message. Only you see your list.'
                : tab === 'meetings'
                ? 'Create a meeting, share the link and see who attended afterwards.'
                : tab === 'contacts'
                  ? 'Find friends by phone number or email and start a private chat.'
                  : 'Pick a chat from the list or find someone new. Messages are end-to-end encrypted.'}
            </Empty>
          </div>
        )}
      </main>
      </Suspense>
    </div>
  );
}
