import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { spacesApi } from '../api/endpoints';
import type { Space } from '../api/types';
import { useAuth } from './AuthContext';
import { useRealtime } from './RealtimeContext';

interface SpacesApi {
  spaces: Space[];
  loaded: boolean;
  totalUnread: number;
  reload: () => Promise<void>;
  byId: (id: number) => Space | undefined;
}
const Ctx = createContext<SpacesApi | null>(null);

/** My communities and channels, kept fresh by the live connection. */
export function SpacesProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const rt = useRealtime();
  const [spaces, setSpaces] = useState<Space[]>([]);
  const [loaded, setLoaded] = useState(false);
  const timer = useRef<number | undefined>(undefined);

  const reload = useCallback(async () => {
    try {
      setSpaces(await spacesApi.list());
    } catch {
      /* keep what we have */
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    if (user) void reload();
    else {
      setSpaces([]);
      setLoaded(false);
    }
  }, [user, reload]);

  useEffect(
    () =>
      rt.subscribe((f) => {
        if (!f.type.startsWith('space.') || f.type === 'space.reaction' || f.type.startsWith('space.comment')) return;
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => void reload(), 250);
      }),
    [rt, reload],
  );

  const value = useMemo<SpacesApi>(
    () => ({ spaces, loaded, reload, totalUnread: spaces.reduce((n, s) => n + s.unread, 0), byId: (id) => spaces.find((s) => s.id === id) }),
    [spaces, loaded, reload],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export function useSpaces(): SpacesApi {
  const c = useContext(Ctx);
  if (!c) throw new Error('SpacesProvider missing');
  return c;
}
