import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { ContactItem, UserPublic } from '../api/types';
import { contactsApi } from '../api/endpoints';
import { useAuth } from './AuthContext';
import { useToast } from './ToastContext';

interface ContactsApi {
  contacts: ContactItem[];
  blocked: UserPublic[];
  loaded: boolean;
  isContact: (id: number) => boolean;
  isBlocked: (id: number) => boolean;
  reload: () => Promise<void>;
  add: (userId: number) => Promise<void>;
  remove: (userId: number) => Promise<void>;
  block: (userId: number) => Promise<void>;
  unblock: (userId: number) => Promise<void>;
}
const Ctx = createContext<ContactsApi | null>(null);

export function ContactsProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const toast = useToast();
  const [contacts, setContacts] = useState<ContactItem[]>([]);
  const [blocked, setBlocked] = useState<UserPublic[]>([]);
  const [loaded, setLoaded] = useState(false);
  const uid = user?.id ?? null;

  const reload = useCallback(async () => {
    try {
      const [c, b] = await Promise.all([contactsApi.list(), contactsApi.blocked()]);
      setContacts(c);
      setBlocked(b);
      setLoaded(true);
    } catch (e) {
      toast.error(e);
    }
  }, [toast]);

  useEffect(() => {
    if (uid == null) {
      setContacts([]);
      setBlocked([]);
      setLoaded(false);
      return;
    }
    void reload();
  }, [uid, reload]);

  const act = useCallback(
    async (fn: () => Promise<unknown>, ok?: string) => {
      try {
        await fn();
        await reload();
        if (ok) toast.success(ok);
      } catch (e) {
        toast.error(e);
        throw e;
      }
    },
    [reload, toast],
  );

  const value = useMemo<ContactsApi>(
    () => ({
      contacts,
      blocked,
      loaded,
      isContact: (id) => contacts.some((c) => c.user.id === id),
      isBlocked: (id) => blocked.some((u) => u.id === id),
      reload,
      add: (id) => act(() => contactsApi.add(id), 'Contact added'),
      remove: (id) => act(() => contactsApi.remove(id), 'Contact removed'),
      block: (id) => act(() => contactsApi.block(id), 'User blocked'),
      unblock: (id) => act(() => contactsApi.unblock(id), 'User unblocked'),
    }),
    [contacts, blocked, loaded, reload, act],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export function useContacts(): ContactsApi {
  const c = useContext(Ctx);
  if (!c) throw new Error('ContactsProvider missing');
  return c;
}
