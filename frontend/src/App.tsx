import { lazy, Suspense, type ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { ThemeProvider } from './contexts/ThemeContext';
import { ToastProvider } from './contexts/ToastContext';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { KeyProvider } from './contexts/KeyContext';
import { ContactsProvider } from './contexts/ContactsContext';
import { RealtimeProvider } from './contexts/RealtimeContext';
import { NotesProvider } from './contexts/NotesContext';
import { AiProvider } from './contexts/AiContext';
import { CallProvider } from './contexts/CallContext';
import { CallOverlay } from './components/CallOverlay';
import { LiveLocationAgent } from './components/chat/LiveLocationAgent';
import { LiveShareBanner } from './components/chat/LiveShareBanner';
import { Loading } from './components/Feedback';
import { PhoneGate } from './components/PhoneGate';
import { wantNameStep } from './lib/nameStep';
import { NameGate } from './components/NameGate';
import { KeyGate } from './components/KeyGate';
import { Login } from './pages/Login';
const JoinSpace = lazy(() => import('./pages/JoinSpace').then((m) => ({ default: m.JoinSpace })));
const PublicChannel = lazy(() => import('./pages/PublicChannel').then((m) => ({ default: m.PublicChannel })));
const JoinGroup = lazy(() => import('./pages/JoinGroup').then((m) => ({ default: m.JoinGroup })));
import { SpacesProvider } from './contexts/SpacesContext';
import { Home } from './pages/Home';
const Settings = lazy(() => import('./pages/Settings').then((m) => ({ default: m.Settings })));
const MeetRoom = lazy(() => import('./pages/MeetRoom').then((m) => ({ default: m.MeetRoom })));
const Attendance = lazy(() => import('./pages/Attendance').then((m) => ({ default: m.Attendance })));
const MeetingSummary = lazy(() => import('./pages/MeetingSummary').then((m) => ({ default: m.MeetingSummary })));

function Authed({ children }: { children: ReactNode }) {
  const { status, user } = useAuth();
  const loc = useLocation();
  if (status === 'loading') return <Loading label="Signing you in" />;
  if (status === 'anon') return <Navigate to="/login" replace state={{ from: loc.pathname + loc.search }} />;
  if (user && (!user.name_prompt_done || wantNameStep())) return <NameGate />;
  if (user && user.phone_required && !user.phone_verified) return <PhoneGate />;
  return (
    <KeyProvider>
      <ContactsProvider>
        <RealtimeProvider>
          <NotesProvider>
            <SpacesProvider>
            <AiProvider>
              <CallProvider>
                {children}
                <CallOverlay />
                <LiveLocationAgent />
                <LiveShareBanner />
              </CallProvider>
            </AiProvider>
            </SpacesProvider>
          </NotesProvider>
        </RealtimeProvider>
      </ContactsProvider>
    </KeyProvider>
  );
}

export function App() {
  return (
    <ThemeProvider>
      <ToastProvider>
        <AuthProvider>
          <BrowserRouter>
            <Suspense fallback={<Loading />}>
            <Routes>
              <Route path="/login" element={<Login />} />
              <Route path="/c/:id" element={<PublicChannel />} />
              <Route path="/meet/:code" element={<Authed><MeetRoom /></Authed>} />
              <Route path="/meetings/:code/attendance" element={<Authed><Attendance /></Authed>} />
              <Route path="/meetings/:code/summary" element={<Authed><MeetingSummary /></Authed>} />
              <Route path="/settings" element={<Authed><KeyGate><Settings /></KeyGate></Authed>} />
              <Route path="/chats/:id" element={<Authed><KeyGate><Home tab="chats" /></KeyGate></Authed>} />
              <Route path="/chats" element={<Authed><KeyGate><Home tab="chats" /></KeyGate></Authed>} />
              <Route path="/calls" element={<Authed><KeyGate><Home tab="calls" /></KeyGate></Authed>} />
              <Route path="/contacts" element={<Authed><KeyGate><Home tab="contacts" /></KeyGate></Authed>} />
              <Route path="/ai/:id" element={<Authed><KeyGate><Home tab="ai" /></KeyGate></Authed>} />
              <Route path="/ai" element={<Authed><KeyGate><Home tab="ai" /></KeyGate></Authed>} />
              <Route path="/notes/:id" element={<Authed><KeyGate><Home tab="notes" /></KeyGate></Authed>} />
              <Route path="/notes" element={<Authed><KeyGate><Home tab="notes" /></KeyGate></Authed>} />
              <Route path="/spaces/:id" element={<Authed><KeyGate><Home tab="spaces" /></KeyGate></Authed>} />
              <Route path="/spaces" element={<Authed><KeyGate><Home tab="spaces" /></KeyGate></Authed>} />
              <Route path="/feed/post/:id" element={<Authed><KeyGate><Home tab="feed" /></KeyGate></Authed>} />
              <Route path="/feed/u/:handle" element={<Authed><KeyGate><Home tab="feed" /></KeyGate></Authed>} />
              <Route path="/notifications" element={<Authed><KeyGate><Home tab="notifications" /></KeyGate></Authed>} />
              <Route path="/feed" element={<Authed><KeyGate><Home tab="feed" /></KeyGate></Authed>} />
              <Route path="/group/:code" element={<Authed><KeyGate><JoinGroup /></KeyGate></Authed>} />
              <Route path="/join/:code" element={<Authed><KeyGate><JoinSpace /></KeyGate></Authed>} />
              <Route path="/meetings" element={<Authed><KeyGate><Home tab="meetings" /></KeyGate></Authed>} />
              <Route path="*" element={<Navigate to="/chats" replace />} />
            </Routes>
            </Suspense>
          </BrowserRouter>
        </AuthProvider>
      </ToastProvider>
    </ThemeProvider>
  );
}
