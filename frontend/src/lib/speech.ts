import { useEffect, useRef, useState } from 'react';

// Minimal typing for the browser Web Speech API (Chrome, Edge and Safari; not Firefox).
interface SRAlt { transcript: string }
interface SRResult { isFinal: boolean; 0: SRAlt; length: number }
interface SREvent { resultIndex: number; results: ArrayLike<SRResult> }
interface SRInstance {
  continuous: boolean; interimResults: boolean; lang: string; maxAlternatives: number;
  onresult: ((e: SREvent) => void) | null; onend: (() => void) | null; onerror: ((e: { error: string }) => void) | null;
  start: () => void; stop: () => void; abort: () => void;
}
type SRCtor = new () => SRInstance;
const ctor = (): SRCtor | null => {
  const w = window as unknown as { SpeechRecognition?: SRCtor; webkitSpeechRecognition?: SRCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};
export const speechSupported = (): boolean => typeof window !== 'undefined' && !!ctor();

/**
 * Turns the user's own speech into text inside their browser (nothing is uploaded for recognition by us; the browser vendor's
 * speech service may process the audio). Sends interim text at most ~3 times a second and every finished sentence.
 */
export function useSpeech(active: boolean, onText: (text: string, final: boolean) => void, onProblem: (msg: string) => void) {
  const cb = useRef(onText);
  cb.current = onText;
  const prob = useRef(onProblem);
  prob.current = onProblem;
  const [running, setRunning] = useState(false);

  useEffect(() => {
    const SR = ctor();
    if (!active || !SR) return;
    let stopped = false;
    let rec: SRInstance | null = null;
    let lastInterim = 0;
    let restarts = 0;
    const lang = navigator.language || 'en-US';

    const start = () => {
      if (stopped) return;
      rec = new SR();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = lang;
      rec.maxAlternatives = 1;
      rec.onresult = (e) => {
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const r = e.results[i];
          const text = r[0].transcript.trim();
          if (!text) continue;
          if (r.isFinal) cb.current(text, true);
          else if (Date.now() - lastInterim > 350) {
            lastInterim = Date.now();
            cb.current(text, false);
          }
        }
      };
      rec.onerror = (e) => {
        if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
          stopped = true;
          prob.current('Captions need microphone permission for speech recognition.');
        } else if (e.error === 'network') {
          prob.current('Speech recognition lost its connection. Captions from you may pause.');
        }
      };
      rec.onend = () => {
        setRunning(false);
        if (stopped) return;
        // browsers end recognition after silence; start again, but back off if it keeps failing
        restarts += 1;
        window.setTimeout(start, Math.min(3000, 250 * restarts));
      };
      try {
        rec.start();
        setRunning(true);
        restarts = 0;
      } catch {
        /* already started */
      }
    };
    start();
    return () => {
      stopped = true;
      setRunning(false);
      try {
        rec?.abort();
      } catch {
        /* ignore */
      }
    };
  }, [active]);

  return running;
}
