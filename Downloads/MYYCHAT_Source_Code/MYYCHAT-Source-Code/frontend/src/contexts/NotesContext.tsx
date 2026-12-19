import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { notesApi } from '../api/endpoints';
import { useAuth } from './AuthContext';
import { useKeys } from './KeyContext';
import { useToast } from './ToastContext';
import { noteKey, openNote, sealNote, sortNotes, type Note, type NotePayload } from '../lib/notes';

interface NotesApi {
  notes: Note[];
  loaded: boolean;
  create: (p?: NotePayload) => Promise<Note | null>;
  update: (id: number, p: NotePayload) => Promise<void>;
  setPinned: (id: number, pinned: boolean) => Promise<void>;
  remove: (id: number) => Promise<void>;
  removeAll: () => Promise<void>;
  reload: () => Promise<void>;
}
const Ctx = createContext<NotesApi | null>(null);

export function NotesProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const keys = useKeys();
  const toast = useToast();
  const [notes, setNotes] = useState<Note[]>([]);
  const [loaded, setLoaded] = useState(false);
  const key = useMemo(() => (keys.pair ? noteKey(keys.pair.secretKey) : null), [keys.pair]);
  const keyRef = useRef(key);
  keyRef.current = key;
  const ready = !!user && keys.state === 'ready' && !!key;

  const reload = useCallback(async () => {
    if (!keyRef.current) return;
    const rows = await notesApi.list();
    setNotes(sortNotes(rows.map((r) => openNote(r, keyRef.current!))));
    setLoaded(true);
  }, []);

  useEffect(() => {
    if (!ready) {
      setNotes([]);
      setLoaded(false);
      return;
    }
    reload().catch((e) => toast.error(e));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  const put = (n: Note) => setNotes((l) => sortNotes(l.some((x) => x.id === n.id) ? l.map((x) => (x.id === n.id ? n : x)) : [...l, n]));

  const create = useCallback<NotesApi['create']>(async (p = { title: '', body: '' }) => {
    if (!keyRef.current) return null;
    try {
      const row = await notesApi.create(sealNote(p, keyRef.current));
      const n = openNote(row, keyRef.current);
      put(n);
      return n;
    } catch (e) {
      toast.error(e);
      return null;
    }
  }, [toast]);

  const update = useCallback<NotesApi['update']>(async (id, p) => {
    if (!keyRef.current) return;
    const row = await notesApi.update(id, sealNote(p, keyRef.current));
    put(openNote(row, keyRef.current));
  }, []);

  const setPinned = useCallback<NotesApi['setPinned']>(async (id, pinned) => {
    try {
      const row = await notesApi.update(id, { pinned });
      if (keyRef.current) put(openNote(row, keyRef.current));
    } catch (e) {
      toast.error(e);
    }
  }, [toast]);

  const remove = useCallback<NotesApi['remove']>(async (id) => {
    try {
      await notesApi.remove(id);
      setNotes((l) => l.filter((n) => n.id !== id));
    } catch (e) {
      toast.error(e);
    }
  }, [toast]);

  const removeAll = useCallback(async () => {
    try {
      await notesApi.removeAll();
      setNotes([]);
    } catch (e) {
      toast.error(e);
    }
  }, [toast]);

  const value = useMemo(() => ({ notes, loaded, create, update, setPinned, remove, removeAll, reload }), [notes, loaded, create, update, setPinned, remove, removeAll, reload]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export function useNotes(): NotesApi {
  const c = useContext(Ctx);
  if (!c) throw new Error('NotesProvider missing');
  return c;
}
