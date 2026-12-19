import { clearNameStep } from '../lib/nameStep';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { AuthResult, Me } from '../api/types';
import { refreshSession, setAccessToken, setSessionLostHandler } from '../api/client';
import { authApi } from '../api/endpoints';
import { setIdentity } from '../lib/e2ee';

interface AuthApi {
  status: 'loading' | 'authed' | 'anon';
  user: Me | null;
  setUser: (u: Me) => void;
  acceptLogin: (r: AuthResult) => void;
  logout: () => Promise<void>;
}
const Ctx = createContext<AuthApi | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthApi['status']>('loading');
  const [user, setUserState] = useState<Me | null>(null);

  useEffect(() => {
    let alive = true;
    setSessionLostHandler(() => {
      setUserState(null);
      setStatus('anon');
    });
    void refreshSession().then((r) => {
      if (!alive) return;
      if (r) {
        setUserState(r.user);
        setStatus('authed');
      } else setStatus('anon');
    });
    return () => {
      alive = false;
      setSessionLostHandler(null);
    };
  }, []);

  const acceptLogin = useCallback((r: AuthResult) => {
    setAccessToken(r.access);
    setUserState(r.user);
    setStatus('authed');
  }, []);

  const logout = useCallback(async () => {
    clearNameStep();
    try {
      await authApi.logout();
    } catch {
      /* cookie may already be gone */
    }
    setAccessToken(null);
    setIdentity(null);
    setUserState(null);
    setStatus('anon');
  }, []);

  const value = useMemo<AuthApi>(() => ({ status, user, setUser: setUserState, acceptLogin, logout }), [status, user, acceptLogin, logout]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export function useAuth(): AuthApi {
  const c = useContext(Ctx);
  if (!c) throw new Error('AuthProvider missing');
  return c;
}
export function useMe(): Me {
  const { user } = useAuth();
  if (!user) throw new Error('Not signed in');
  return user;
}
