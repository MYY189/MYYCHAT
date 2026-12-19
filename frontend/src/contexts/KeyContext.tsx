import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useAuth } from './AuthContext';
import { b64, encryptBackup, restoreBackup, type KeyBackup, type KeyPair } from '../lib/crypto';
import { createFreshIdentity, ensureIdentity, pairFromSecret, storeLocalSecret } from '../lib/keys';
import { setIdentity, clearCaches } from '../lib/e2ee';
import { keysApi } from '../api/endpoints';
import { errMessage } from '../api/client';

type State = 'loading' | 'ready' | 'needs_restore' | 'error';
interface KeyApi {
  state: State;
  error: string | null;
  pair: KeyPair | null;
  backup: KeyBackup | null;
  hasBackup: boolean;
  restore: (passphrase: string, from?: KeyBackup) => Promise<void>;
  startFresh: () => Promise<void>;
  saveBackup: (passphrase: string) => Promise<void>;
  retry: () => void;
}
const Ctx = createContext<KeyApi | null>(null);

export function KeyProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const [state, setState] = useState<State>('loading');
  const [error, setError] = useState<string | null>(null);
  const [pair, setPair] = useState<KeyPair | null>(null);
  const [backup, setBackup] = useState<KeyBackup | null>(null);
  const [serverPublic, setServerPublic] = useState<string | null>(null);
  const [hasBackup, setHasBackup] = useState(false);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (userId == null) {
      setState('loading');
      setPair(null);
      setBackup(null);
      setHasBackup(false);
      return;
    }
    let alive = true;
    setState('loading');
    void ensureIdentity(userId)
      .then(async (s) => {
        if (!alive) return;
        if (s.state === 'ready') {
          setIdentity(s.pair);
          setPair(s.pair);
          setState('ready');
          try {
            const k = await keysApi.me();
            if (alive) {
              setBackup(k.backup);
              setHasBackup(!!k.backup);
            }
          } catch {
            /* non-fatal */
          }
        } else {
          setBackup(s.backup);
          setHasBackup(!!s.backup);
          setServerPublic(s.serverPublic);
          setState('needs_restore');
        }
      })
      .catch((e) => {
        if (!alive) return;
        setError(errMessage(e));
        setState('error');
      });
    return () => {
      alive = false;
    };
  }, [userId, tick]);

  const restore = useCallback(
    async (passphrase: string, from?: KeyBackup) => {
      const source = from ?? backup; // a copy from Google Drive or a file works the same as the server copy
      if (!source || userId == null) throw new Error('No backup is stored for this account.');
      let sk: Uint8Array;
      try {
        sk = await restoreBackup(source, passphrase);
      } catch {
        throw new Error('That passphrase does not unlock the backup.');
      }
      const p = pairFromSecret(sk);
      if (serverPublic && b64(p.publicKey) !== serverPublic) throw new Error('The backup does not match the published key.');
      storeLocalSecret(userId, sk);
      clearCaches();
      setIdentity(p);
      setPair(p);
      setState('ready');
    },
    [backup, userId, serverPublic],
  );

  const startFresh = useCallback(async () => {
    if (userId == null) return;
    const p = await createFreshIdentity(userId);
    clearCaches();
    setIdentity(p);
    setPair(p);
    setBackup(null);
    setHasBackup(false);
    setState('ready');
  }, [userId]);

  const saveBackup = useCallback(
    async (passphrase: string) => {
      if (!pair) throw new Error('No key on this device');
      const b = await encryptBackup(pair.secretKey, passphrase);
      await keysApi.put(b64(pair.publicKey), b);
      setBackup(b);
      setHasBackup(true);
    },
    [pair],
  );

  const value = useMemo<KeyApi>(
    () => ({ state, error, pair, backup, hasBackup, restore, startFresh, saveBackup, retry: () => setTick((t) => t + 1) }),
    [state, error, pair, backup, hasBackup, restore, startFresh, saveBackup],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export function useKeys(): KeyApi {
  const c = useContext(Ctx);
  if (!c) throw new Error('KeyProvider missing');
  return c;
}
