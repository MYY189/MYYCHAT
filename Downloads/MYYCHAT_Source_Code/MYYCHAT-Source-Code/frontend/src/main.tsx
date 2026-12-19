import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { installPopoverGuard } from './lib/popoverGuard';
import { App } from './App';
import './styles.css';
import './templates.css';
import './nav.css';
import './social.css';
import './groups.css';
import './spaces.css';
import './linking.css';
import './location.css';
import './settings.css';
import './calls.css';
import './notifications.css';
import './wa.css';
import './spaces-pro.css';
import './polish.css';
import { ErrorBoundary } from './components/ErrorBoundary';

installPopoverGuard();

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);

// Installable app: the service worker only runs in the built site (not in `npm run dev`).
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  });
}
