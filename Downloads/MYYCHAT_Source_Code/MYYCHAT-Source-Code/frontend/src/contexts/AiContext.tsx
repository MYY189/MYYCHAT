import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { aiApi, type AiConfig, type AiProfile, type AiQuota, type AiThread } from '../api/endpoints';
import { useAuth } from './AuthContext';
import { useKeys } from './KeyContext';
import { useToast } from './ToastContext';

interface AiApi {
  config: AiConfig | null;
  profile: AiProfile | null;
  threads: AiThread[];
  loaded: boolean;
  configured: boolean;
  setQuota: (q: AiQuota) => void;
  upsertThread: (t: AiThread) => void;
  createThread: (provider?: string) => Promise<AiThread | null>;
  renameThread: (id: number, title: string) => Promise<void>;
  removeThread: (id: number) => Promise<void>;
  removeAll: () => Promise<void>;
  saveProfile: (p: Partial<AiProfile>) => Promise<boolean>;
}
const Ctx = createContext<AiApi | null>(null);
const byRecent = (l: AiThread[]) => [...l].sort((a, b) => +new Date(b.updated_at) - +new Date(a.updated_at) || b.id - a.id);

export function AiProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const keys = useKeys();
  const toast = useToast();
  const [config, setConfig] = useState<AiConfig | null>(null);
  const [profile, setProfile] = useState<AiProfile | null>(null);
  const [threads, setThreads] = useState<AiThread[]>([]);
  const [loaded, setLoaded] = useState(false);
  const ready = !!user && keys.state === 'ready';

  useEffect(() => {
    if (!ready) { setConfig(null); setProfile(null); setThreads([]); setLoaded(false); return; }
    let alive = true;
    Promise.all([aiApi.config(), aiApi.profile(), aiApi.threads()])
      .then(([c, p, t]) => { if (alive) { setConfig(c); setProfile(p); setThreads(byRecent(t)); setLoaded(true); } })
      .catch((e) => { if (alive) { setLoaded(true); toast.error(e); } });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  const upsertThread = useCallback((t: AiThread) => setThreads((l) => byRecent(l.some((x) => x.id === t.id) ? l.map((x) => (x.id === t.id ? t : x)) : [t, ...l])), []);
  const setQuota = useCallback((quota: AiQuota) => setConfig((c) => (c ? { ...c, quota } : c)), []);

  const createThread = useCallback(async (provider?: string) => {
    try { const t = await aiApi.create(provider ? { provider } : {}); upsertThread(t); return t; } catch (e) { toast.error(e); return null; }
  }, [toast, upsertThread]);
  const renameThread = useCallback(async (id: number, title: string) => {
    try { upsertThread(await aiApi.rename(id, title)); } catch (e) { toast.error(e); }
  }, [toast, upsertThread]);
  const removeThread = useCallback(async (id: number) => {
    try { await aiApi.remove(id); setThreads((l) => l.filter((t) => t.id !== id)); } catch (e) { toast.error(e); }
  }, [toast]);
  const removeAll = useCallback(async () => {
    try { await aiApi.removeAll(); setThreads([]); } catch (e) { toast.error(e); }
  }, [toast]);
  const saveProfile = useCallback(async (p: Partial<AiProfile>) => {
    try { setProfile(await aiApi.saveProfile(p)); return true; } catch (e) { toast.error(e); return false; }
  }, [toast]);

  const configured = !!config?.providers.some((p) => p.available);
  const value = useMemo(() => ({ config, profile, threads, loaded, configured, setQuota, upsertThread, createThread, renameThread, removeThread, removeAll, saveProfile }),
    [config, profile, threads, loaded, configured, setQuota, upsertThread, createThread, renameThread, removeThread, removeAll, saveProfile]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export function useAi(): AiApi {
  const c = useContext(Ctx);
  if (!c) throw new Error('AiProvider missing');
  return c;
}
