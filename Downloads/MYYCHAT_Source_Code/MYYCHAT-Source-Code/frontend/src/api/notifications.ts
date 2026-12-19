import { get, post, del } from './client';

/** Kinds the server sends. `task` = a due reminder or a meeting about to start; `invite` = meeting invite. */
export type NotifKind = 'mention' | 'reply' | 'task' | 'invite' | 'missed_call';
export interface NotifActor { id: number; name: string; avatar_url: string | null }
export interface NotifRow {
  id: number;
  kind: NotifKind;
  title: string;
  body: string;
  /** In-app route, e.g. /feed/post/12, /meet/abc, /chats/3, /spaces/2 */
  link: string;
  actor: NotifActor | null;
  created_at: string;
  read_at: string | null;
}
export interface NotifPage {
  results: NotifRow[];
  next_before: number | null;
  unread_count: number;
  unread_by_kind: Partial<Record<NotifKind, number>>;
}

export const notifApi = {
  list: (kind: NotifKind | null, before?: number | null) => {
    const q = new URLSearchParams();
    if (kind) q.set('kind', kind);
    if (before) q.set('before', String(before));
    const s = q.toString();
    return get<NotifPage>(`/api/notifications/${s ? `?${s}` : ''}`);
  },
  unreadCount: () => get<{ count: number }>('/api/notifications/unread-count/'),
  read: (id: number) => post<{ unread: number }>(`/api/notifications/${id}/read/`),
  readAll: () => post<{ unread: number }>('/api/notifications/read-all/'),
  remove: (id: number) => del<{ unread: number }>(`/api/notifications/${id}/`),
};
