import { useEffect, useState } from 'react';

interface InstallEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferred: InstallEvent | null = null;
const listeners = new Set<() => void>();
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // keep it so our own button can show the browser's install dialog
    deferred = e as InstallEvent;
    listeners.forEach((l) => l());
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    listeners.forEach((l) => l());
  });
}

export function isInstalled(): boolean {
  return window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}
export function platformHint(ua = navigator.userAgent): 'ios' | 'android' | 'desktop' {
  if (/iphone|ipad|ipod/i.test(ua) || (/macintosh/i.test(ua) && navigator.maxTouchPoints > 1)) return 'ios';
  if (/android/i.test(ua)) return 'android';
  return 'desktop';
}

/** `canPrompt`: the browser offered an install dialog. `install()` shows it. */
export function useInstall() {
  const [, tick] = useState(0);
  useEffect(() => {
    const l = () => tick((n) => n + 1);
    listeners.add(l);
    return () => void listeners.delete(l);
  }, []);
  return {
    installed: isInstalled(),
    canPrompt: !!deferred,
    platform: platformHint(),
    install: async (): Promise<boolean> => {
      if (!deferred) return false;
      const ev = deferred;
      await ev.prompt();
      const r = await ev.userChoice;
      if (r.outcome === 'accepted') deferred = null;
      listeners.forEach((l) => l());
      return r.outcome === 'accepted';
    },
  };
}
