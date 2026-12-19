/** Spaces V2 (communities and channels): types and API calls. Kept apart from api/types.ts and api/endpoints.ts. */
import { get, post, put, patch, del, rawRequest } from './client';
import type { MentionT, PostBody, PostMediaT, PostPollT, Space, SpaceMemberRow, SpacePost, SpacePreview } from './types';
import { saveBlob } from '../lib/util';

export type ProRole = 'owner' | 'admin' | 'moderator' | 'editor' | 'member';
export type NotifyLevel = 'all' | 'mentions' | 'none';
export type RsvpStatus = 'going' | 'maybe' | 'no';
export const CATEGORIES = ['news', 'education', 'tech', 'business', 'sports', 'entertainment', 'health', 'community', 'other'] as const;
export const categoryLabel = (c: string) => (c ? c.charAt(0).toUpperCase() + c.slice(1) : '');
export const ROLE_LABEL: Record<ProRole, string> = { owner: 'Owner', admin: 'Admin', moderator: 'Moderator', editor: 'Editor', member: 'Member' };

export interface Topic { id: number; name: string; announce_only: boolean; members_can_post: boolean }

/** A space as the V2 server returns it (extends the old Space shape). */
export interface SpaceX extends Omit<Space, 'my_role'> {
  my_role: ProRole;
  category: string; verified: boolean; join_mode: 'open' | 'approval'; join_question: string;
  welcome: string; rules: string; rules_accepted: boolean; slow_mode_seconds: number; archived: boolean; retention_days: number;
  notify: NotifyLevel; muted_until: string | null; can_write: boolean; can_moderate: boolean; topics: Topic[];
  banned_words?: string[]; pending_requests?: number; open_reports?: number;
}
/** The shared spaces list is typed with the old shape; at runtime it has all V2 fields. */
export const asPro = (s: Space | undefined | null): SpaceX | undefined => (s ? (s as unknown as SpaceX) : undefined);
export const isAdminRole = (r: ProRole) => r === 'owner' || r === 'admin';

export interface EventInfo {
  title: string; starts_at: string; ends_at: string | null; place: string; link: string;
  going: number; maybe: number; my_rsvp: RsvpStatus | null;
}
export type ProPoll = PostPollT & { quiz?: boolean; correct?: number | null };
export type PostStatus = 'published' | 'scheduled' | 'draft';
export type ProPost = Omit<SpacePost, 'poll'> & {
  poll: ProPoll | null; topic_id: number | null; status: PostStatus; publish_at: string | null;
  event: EventInfo | null; saved: boolean; mine: boolean; views?: number; space_name?: string;
};
export interface ProPostBody extends Omit<PostBody, 'poll'> {
  poll?: { question: string; options: string[]; multiple: boolean; closes_at: string | null; correct?: number };
  topic_id?: number | null; draft?: boolean; publish_at?: string;
  event?: { title: string; starts_at: string; ends_at?: string; place?: string; link?: string };
}
export interface PostQuery { before?: number; q?: string; mentions?: boolean; topic?: number; saved?: boolean; type?: 'event' | 'media'; status?: 'scheduled' | 'draft' }
export interface PostPage { posts: ProPost[]; has_more: boolean; pinned: ProPost | null }

export interface SpacePreviewX extends SpacePreview { category: string; verified: boolean; join_mode: 'open' | 'approval'; join_question: string; pending?: boolean }
export type ProMemberRow = Omit<SpaceMemberRow, 'role'> & { role: ProRole; last_active_at: string | null; muted: boolean };
export interface JoinRequestRow { id: number; user_id: number; name: string; avatar_url: string | null; answer: string; created_at: string }
export interface ReportRow { id: number; kind: 'post' | 'comment'; post_id: number; comment_id: number | null; text: string; reason: string; status: string; created_at: string; reporter: string }
export interface BanRow { user_id: number; name: string; reason: string; created_at: string }
export interface ModLogRow { id: number; actor: string | null; action: string; target: string; detail: string; created_at: string }
export interface NotificationRow { id: number; space_id: number | null; space: string | null; kind: string; text: string; post_id: number | null; created_at: string; read: boolean }
export interface NotificationList { unread: number; items: NotificationRow[] }
export interface LibraryItem extends PostMediaT { post_id: number; created_at: string }
export interface Insights {
  members: number; joined_30d: number; joins_by_day: Record<string, number>; posts: number; views_total: number; reactions_total: number; comments_total: number;
  top_posts: { id: number; text: string; created_at: string; views: number; reactions: number; comments: number; score: number }[];
  polls: { post_id: number; question: string; voters: number; options: { text: string; votes: number }[] }[];
  pending_requests: number; open_reports: number;
}
export interface PublicPost { id: number; text: string; created_at: string; reactions: Record<string, number>; media: PostMediaT[]; has_more_media: boolean; mentions?: MentionT[] }
export interface PublicPage {
  id: number; name: string; description: string; category: string; verified: boolean; follower_count: number; join_mode: 'open' | 'approval'; posts: PublicPost[];
}
export interface SettingsPatch {
  category?: string; join_mode?: 'open' | 'approval'; join_question?: string; welcome?: string; rules?: string;
  slow_mode_seconds?: number; banned_words?: string[]; archived?: boolean; retention_days?: number;
  name?: string; description?: string; is_public?: boolean; comments_on?: boolean;
}
export type ModAction = 'mute' | 'unmute' | 'kick' | 'ban';

const qs = (o: Record<string, string | number | boolean | undefined>) => {
  const p = Object.entries(o).filter(([, v]) => v !== undefined && v !== '' && v !== false).map(([k, v]) => `${k}=${encodeURIComponent(String(v === true ? 1 : v))}`);
  return p.length ? `?${p.join('&')}` : '';
};
export type JoinOutcome = SpaceX | { pending: true };
export const isPending = (r: JoinOutcome): r is { pending: true } => 'pending' in r && (r as { pending?: boolean }).pending === true;

export const proApi = {
  // posts
  posts: (id: number, q: PostQuery = {}) =>
    get<PostPage>(`/api/spaces/${id}/posts/${qs({ before: q.before, q: q.q?.trim(), mentions: q.mentions ? 'me' : undefined, topic: q.topic, saved: q.saved, type: q.type, status: q.status })}`),
  createPost: (id: number, body: ProPostBody) => post<ProPost>(`/api/spaces/${id}/posts/`, body),
  patchPost: (id: number, pid: number, b: { text?: string; pinned?: boolean; publish?: boolean; publish_at?: string; event?: ProPostBody['event'] }) => patch<ProPost>(`/api/spaces/${id}/posts/${pid}/`, b),
  // topics
  topics: (id: number) => get<Topic[]>(`/api/spaces/${id}/topics/`),
  addTopic: (id: number, b: Partial<Omit<Topic, 'id'>> & { name: string }) => post<Topic>(`/api/spaces/${id}/topics/`, b),
  editTopic: (id: number, tid: number, b: Partial<Omit<Topic, 'id'>>) => patch<Topic>(`/api/spaces/${id}/topics/${tid}/`, b),
  deleteTopic: (id: number, tid: number) => del(`/api/spaces/${id}/topics/${tid}/`),
  // me
  setNotify: (id: number, notify: NotifyLevel) => patch<SpaceX>(`/api/spaces/${id}/me/`, { notify }),
  acceptRules: (id: number) => post<SpaceX>(`/api/spaces/${id}/accept-rules/`),
  // settings
  update: (id: number, b: SettingsPatch) => patch<SpaceX>(`/api/spaces/${id}/`, b),
  // joining
  joinPublic: (id: number, answer?: string) => post<JoinOutcome>(`/api/spaces/${id}/join/`, answer ? { answer } : {}),
  joinByCode: (code: string, answer?: string) => post<JoinOutcome>(`/api/spaces/join/${encodeURIComponent(code)}/`, answer ? { answer } : {}),
  preview: (code: string) => get<SpacePreviewX>(`/api/spaces/join/${encodeURIComponent(code)}/`),
  discover: (q: { q?: string; category?: string; sort?: 'new' | 'trending' | 'popular' }) =>
    get<(SpacePreviewX & { joined: boolean })[]>(`/api/spaces/discover/${qs({ q: q.q?.trim(), category: q.category, sort: q.sort })}`),
  // members + moderation
  members: (id: number) => get<ProMemberRow[]>(`/api/spaces/${id}/members/`),
  setRole: (id: number, uid: number, role: Exclude<ProRole, 'owner'>) => patch<ProMemberRow>(`/api/spaces/${id}/members/${uid}/`, { role }),
  moderate: (id: number, uid: number, b: { action: ModAction; hours?: number; reason?: string }) => post<void>(`/api/spaces/${id}/members/${uid}/moderate/`, b),
  bans: (id: number) => get<BanRow[]>(`/api/spaces/${id}/bans/`),
  unban: (id: number, uid: number) => del(`/api/spaces/${id}/bans/${uid}/`),
  joinRequests: (id: number) => get<JoinRequestRow[]>(`/api/spaces/${id}/join-requests/`),
  approve: (id: number, rid: number) => post<void>(`/api/spaces/${id}/join-requests/${rid}/approve/`),
  deny: (id: number, rid: number) => post<void>(`/api/spaces/${id}/join-requests/${rid}/deny/`),
  reportPost: (id: number, pid: number, reason: string) => post<void>(`/api/spaces/${id}/posts/${pid}/report/`, { reason }),
  reportComment: (id: number, cid: number, reason: string) => post<void>(`/api/spaces/${id}/comments/${cid}/report/`, { reason }),
  reports: (id: number) => get<ReportRow[]>(`/api/spaces/${id}/reports/`),
  resolveReport: (id: number, rid: number, remove: boolean) => post<void>(`/api/spaces/${id}/reports/${rid}/resolve/`, { remove }),
  modlog: (id: number) => get<ModLogRow[]>(`/api/spaces/${id}/modlog/`),
  // per post
  save: (id: number, pid: number, on: boolean) => (on ? put<{ saved: boolean }>(`/api/spaces/${id}/posts/${pid}/save/`, {}) : del<{ saved: boolean }>(`/api/spaces/${id}/posts/${pid}/save/`)),
  rsvp: (id: number, pid: number, status: RsvpStatus | null) => put<EventInfo>(`/api/spaces/${id}/posts/${pid}/rsvp/`, { status }),
  attendees: (id: number, pid: number) => get<{ user_id: number; name: string; status: RsvpStatus }[]>(`/api/spaces/${id}/posts/${pid}/rsvp/`),
  share: (id: number, pid: number, text?: string) => post<{ id: number }>(`/api/spaces/${id}/posts/${pid}/share/`, text ? { text } : {}),
  views: (id: number, post_ids: number[]) => post<void>(`/api/spaces/${id}/views/`, { post_ids }),
  // library, insights, export
  library: (id: number, tab: 'gallery' | 'files') => get<LibraryItem[]>(`/api/spaces/${id}/library/?tab=${tab}`),
  insights: (id: number) => get<Insights>(`/api/spaces/${id}/insights/`),
  exportFile: async (id: number, format: 'json' | 'csv') => {
    const blob = await (await rawRequest('GET', `/api/spaces/${id}/export/?format=${format}`)).blob();
    saveBlob(blob, `space-${id}.${format}`);
  },
  // notifications
  notifications: () => get<NotificationList>('/api/space-notifications/'),
  markAllRead: () => post<void>('/api/space-notifications/'),
  saved: () => get<ProPost[]>('/api/saved-posts/'),
  // public page (no sign-in)
  publicPage: (id: number) => get<PublicPage>(`/api/spaces/public/${id}/`, { auth: false }),
};

/* ------------------------------------------------------------------ calendar file */
const icsDate = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const icsText = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
/** RFC 5545 lines are folded at 75 bytes; we fold by characters, which is safe for the ASCII-heavy fields we write. */
const fold = (line: string) => (line.length <= 73 ? line : line.match(/.{1,73}/g)!.join('\r\n '));

/** A single-event calendar file (.ics) built in the browser. */
export function buildIcs(ev: Pick<EventInfo, 'title' | 'starts_at' | 'ends_at' | 'place' | 'link'>, uid: string, now: Date = new Date()): string {
  const start = new Date(ev.starts_at);
  const end = ev.ends_at ? new Date(ev.ends_at) : new Date(start.getTime() + 3600_000);
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//MYY//Spaces//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'BEGIN:VEVENT', `UID:${uid}`, `DTSTAMP:${icsDate(now)}`, `DTSTART:${icsDate(start)}`, `DTEND:${icsDate(end)}`,
    `SUMMARY:${icsText(ev.title)}`,
    ...(ev.place ? [`LOCATION:${icsText(ev.place)}`] : []),
    ...(ev.link ? [`URL:${ev.link}`, `DESCRIPTION:${icsText(ev.link)}`] : []),
    'END:VEVENT', 'END:VCALENDAR',
  ];
  return lines.map(fold).join('\r\n') + '\r\n';
}
export function downloadIcs(ev: EventInfo, spaceId: number, postId: number) {
  const blob = new Blob([buildIcs(ev, `space-${spaceId}-post-${postId}@myy`)], { type: 'text/calendar;charset=utf-8' });
  saveBlob(blob, `${ev.title.replace(/[^\w-]+/g, '_').slice(0, 40) || 'event'}.ics`);
}

/* ------------------------------------------------------------------ view tracking */
const seenViews = new Map<number, Set<number>>();
const queued = new Map<number, Set<number>>();
let flushTimer: number | undefined;
function flushViews() {
  flushTimer = undefined;
  for (const [space, ids] of queued) {
    const list = [...ids];
    queued.delete(space);
    for (let i = 0; i < list.length; i += 100) void proApi.views(space, list.slice(i, i + 100)).catch(() => undefined);
  }
}
/** Remember that a post was on screen. Each post is reported once per session; reports are sent in batches. */
export function trackView(spaceId: number, postId: number) {
  let seen = seenViews.get(spaceId);
  if (!seen) seenViews.set(spaceId, (seen = new Set()));
  if (seen.has(postId)) return;
  seen.add(postId);
  let q = queued.get(spaceId);
  if (!q) queued.set(spaceId, (q = new Set()));
  q.add(postId);
  if (flushTimer === undefined) flushTimer = window.setTimeout(flushViews, 1500);
}

export function fmtWhen(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}
/** "2026-11-08T14:30" for <input type=datetime-local>, from a Date. */
export function toLocalInput(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
/** A datetime-local value (local time) to an ISO string the server understands. */
export const localToIso = (v: string) => new Date(v).toISOString();
