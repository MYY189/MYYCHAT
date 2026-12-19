import { get, post, put, patch, del, rawRequest } from './client';
import type {
  AttendanceReport, AuthConfig, AuthResult, ContactItem, Conversation, IceServer, JoinResult, KeysMe, Me,
  LinkPoll, LinkPreview, LinkStart, Meeting, MeetingSettings, Space, SpaceComment, SpaceMemberRow, SpacePost, SpacePreview, SpaceRole, Message, MessagePage, MsgType, PollState, Privacy, SessionInfo, UserPublic, AttachmentRef,
  GroupAuditRow, GroupJoinPreview, GroupJoinRequestRow, GroupReportRow, ScheduledMsg,
  Mentionable, PostBody, PostMediaT, PostPollT,
  SocialPage, SocialPerson, SocialPostT, SocialProfileT, SocialRel, SocialThread, SocialUser,
} from './types';
import type { KeyBackup, Wrapped } from '../lib/crypto';

export const authApi = {
  config: () => get<AuthConfig>('/api/auth/config/', { auth: false }),
  captcha: () => get<{ captcha_id: string; svg: string }>('/api/auth/captcha/', { auth: false }),
  requestOtp: (body: { email: string; captcha_id?: string; captcha_answer?: string; captcha_token?: string }) =>
    post<{ detail: string }>('/api/auth/otp/request/', body, { auth: false }),
  verifyOtp: (email: string, otp: string) => post<AuthResult>('/api/auth/otp/verify/', { email, otp }, { auth: false }),
  phoneStart: (phone: string) => post<{ detail: string; expires_in: number }>('/api/auth/phone/start/', { phone }),
  phoneVerify: (phone: string, code: string) => post<Me>('/api/auth/phone/verify/', { phone, code }),
  google: (credential: string) => post<AuthResult>('/api/auth/google/', { credential }, { auth: false }),
  logout: () => post<void>('/api/auth/logout/', {}, { auth: false }),
  logoutAll: () => post<void>('/api/auth/logout-all/'),
  sessions: () => get<SessionInfo[]>('/api/auth/sessions/'),
  revokeSession: (id: number) => del(`/api/auth/sessions/${id}/`),
  // QR device linking (V3.12)
  linkStart: (public_key: string, device_label: string) => post<LinkStart>('/api/auth/link/start/', { public_key, device_label }, { auth: false }),
  linkPoll: (code: string, secret: string) => get<LinkPoll>(`/api/auth/link/${encodeURIComponent(code)}/?secret=${encodeURIComponent(secret)}`, { auth: false }),
  linkPreview: (code: string) => get<LinkPreview>(`/api/auth/link/${encodeURIComponent(code)}/preview/`),
  linkApprove: (code: string, body: { eph_public: string; nonce: string; box: string }) =>
    post<{ detail: string }>(`/api/auth/link/${encodeURIComponent(code)}/approve/`, body),
};

export const meApi = {
  get: () => get<Me>('/api/me/'),
  update: (b: Partial<Pick<Me, 'name' | 'about' | 'phone' | 'avatar_url' | 'phone_prompt_done' | 'name_prompt_done'>> & { privacy?: Partial<Privacy> }) => patch<Me>('/api/me/', b),
  avatar: (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return post<Me>('/api/me/avatar/', fd);
  },
  remove: () => del('/api/me/'),
  export: async (): Promise<Blob> => (await rawRequest('GET', '/api/me/export/')).blob(),
};

export const keysApi = {
  me: () => get<KeysMe>('/api/keys/me/'),
  put: (public_key: string, backup: KeyBackup | null) =>
    put<{ public_key: string; has_backup: boolean; updated_at: string }>('/api/keys/me/', { public_key, backup }),
  user: (id: number) => get<{ user_id: number; public_key: string; updated_at: string }>(`/api/keys/${id}/`),
};

export const usersApi = {
  searchPhone: (phone: string) => get<{ results: UserPublic[] }>(`/api/users/search/?phone=${encodeURIComponent(phone)}`),
  searchEmail: (email: string) => get<{ results: UserPublic[] }>(`/api/users/search/?email=${encodeURIComponent(email)}`),
  report: (id: number, reason: string) => post<void>(`/api/users/${id}/report/`, { reason }),
};

export const contactsApi = {
  list: () => get<ContactItem[]>('/api/contacts/'),
  add: (user_id: number) => post<ContactItem>('/api/contacts/', { user_id }),
  remove: (id: number) => del(`/api/contacts/${id}/`),
  block: (id: number) => post<void>(`/api/contacts/${id}/block/`),
  unblock: (id: number) => post<void>(`/api/contacts/${id}/unblock/`),
  blocked: () => get<UserPublic[]>('/api/contacts/blocked/'),
};

export interface SendBody {
  conversation_id?: number;
  msg_type: MsgType;
  ciphertext: string;
  nonce: string;
  key_version: number;
  attachment_id: number | null;
  reply_to: number | null;
  client_id: string;
  poll?: { option_count: number; multiple: boolean; closes_at: string | null };
}

export const msgApi = {
  react: (id: number, emoji: string | null) => put<{ message_id: number; reactions: { emoji: string; user_ids: number[] }[] }>(`/api/messages/${id}/reaction/`, { emoji }),
  vote: (id: number, options: number[]) => put<PollState>(`/api/messages/${id}/vote/`, { options }),
  closePoll: (id: number) => post<PollState>(`/api/messages/${id}/poll/close/`),
};

export const convApi = {
  list: () => get<Conversation[]>('/api/conversations/'),
  direct: (user_id: number) => post<Conversation>('/api/conversations/', { type: 'direct', user_id }),
  group: (name: string, member_ids: number[], wrapped_keys: Record<string, Wrapped>) =>
    post<Conversation>('/api/conversations/', { type: 'group', name, member_ids, wrapped_keys }),
  get: (id: number) => get<Conversation>(`/api/conversations/${id}/`),
  image: (id: number, kind: 'avatar' | 'banner', file: File) => { const fd = new FormData(); fd.append('file', file); return post<Conversation>(`/api/conversations/${id}/image/${kind}/`, fd); },
  removeImage: (id: number, kind: 'avatar' | 'banner') => del<Conversation>(`/api/conversations/${id}/image/${kind}/`),
  patch: (id: number, b: { name?: string; muted?: boolean; pinned?: boolean; archived?: boolean }) =>
    patch<Conversation>(`/api/conversations/${id}/`, b),
  addMember: (id: number, user_id: number, wrapped_keys: Record<string, Wrapped>) =>
    post<Conversation>(`/api/conversations/${id}/members/`, { user_id, wrapped_keys }),
  removeMember: (id: number, user_id: number, rotation?: { key_version: number; wrapped_keys: Record<string, Wrapped> }) =>
    del(`/api/conversations/${id}/members/${user_id}/`, rotation),
  messages: (id: number, before?: number, limit = 50) =>
    get<MessagePage>(`/api/conversations/${id}/messages/?limit=${limit}${before ? `&before=${before}` : ''}`),
  send: (id: number, b: Omit<SendBody, 'conversation_id'>) => post<Message>(`/api/conversations/${id}/messages/`, b),
  clear: (id: number) => post<void>(`/api/conversations/${id}/clear/`),
  read: (id: number, message_id: number) => post<void>(`/api/conversations/${id}/read/`, { message_id }),
  deleteMessage: (id: number) => del(`/api/messages/${id}/`),
  editMessage: (id: number, ciphertext: string, nonce: string, live = false) => patch<Message>(`/api/messages/${id}/`, live ? { ciphertext, nonce, live: true } : { ciphertext, nonce }),
  upload: (blob: Blob) => {
    const fd = new FormData();
    fd.append('file', blob, 'blob.bin');
    return post<AttachmentRef>('/api/attachments/', fd);
  },
};

export type GroupSettingsBody = {
  description?: string;
  rules?: string;
  welcome_message?: string;
  join_mode?: 'open' | 'approval';
  slow_mode_seconds?: number;
  disappear_ttl?: number;
};

export const groupsApi = {
  settings: (id: number, b: GroupSettingsBody) => patch<Conversation>(`/api/conversations/${id}/`, b),
  invite: (id: number) => post<{ invite_code: string; join_mode: string }>(`/api/conversations/${id}/invite/`),
  revokeInvite: (id: number) => del(`/api/conversations/${id}/invite/`),
  preview: (code: string) => get<GroupJoinPreview>(`/api/chat/groups/join/${encodeURIComponent(code)}/`),
  join: (code: string) => post<{ status: 'member' | 'pending'; conversation_id: number | null; request_id?: number }>(`/api/chat/groups/join/${encodeURIComponent(code)}/`),
  requests: (id: number) => get<GroupJoinRequestRow[]>(`/api/conversations/${id}/requests/`),
  approve: (id: number, reqId: number, wrapped_keys: Record<string, Wrapped>) =>
    post<{ status: string; welcome_message: string; conversation: Conversation }>(`/api/conversations/${id}/requests/${reqId}/approve/`, { wrapped_keys }),
  deny: (id: number, reqId: number) => post<{ status: string }>(`/api/conversations/${id}/requests/${reqId}/deny/`),
  setMember: (id: number, uid: number, b: { role?: 'admin' | 'moderator' | 'member'; muted_until?: string | null }) =>
    patch<Conversation>(`/api/conversations/${id}/members/${uid}/`, b),
  audit: (id: number, before?: number) =>
    get<{ results: GroupAuditRow[]; has_more: boolean }>(`/api/conversations/${id}/audit/${before ? `?before=${before}` : ''}`),
  reports: (id: number) => get<GroupReportRow[]>(`/api/conversations/${id}/reports/`),
  resolveReport: (id: number, reportId: number) => post<void>(`/api/conversations/${id}/reports/${reportId}/resolve/`),
  report: (messageId: number, reason: string) => post<{ id: number; created: boolean }>(`/api/messages/${messageId}/report/`, { reason }),
  scheduled: (id: number) => get<ScheduledMsg[]>(`/api/conversations/${id}/scheduled/`),
  schedule: (id: number, b: { ciphertext: string; nonce: string; key_version: number; send_at: string }) =>
    post<ScheduledMsg>(`/api/conversations/${id}/scheduled/`, b),
  cancelScheduled: (sid: number) => del(`/api/scheduled/${sid}/`),
};

export const meetApi = {
  create: (b: { title: string; scheduled_at?: string | null; settings?: Partial<MeetingSettings> }) => post<Meeting>('/api/meetings/', b),
  list: () => get<Meeting[]>('/api/meetings/'),
  get: (code: string) => get<Meeting>(`/api/meetings/${code}/`),
  join: (code: string) => post<JoinResult>(`/api/meetings/${code}/join/`),
  end: (code: string) => post<void>(`/api/meetings/${code}/end/`),
  attendance: (code: string) => get<AttendanceReport>(`/api/meetings/${code}/attendance/`),
  summary: (code: string) => get<MeetingSummary>(`/api/meetings/${code}/summary/`),
  makeSummary: (code: string, provider?: string) => post<MeetingSummary>(`/api/meetings/${code}/summary/`, provider ? { provider } : {}),
  transcript: async (code: string): Promise<Blob> => (await rawRequest('GET', `/api/meetings/${code}/transcript/`)).blob(),
  exportCsv: async (code: string): Promise<Blob> =>
    (await rawRequest('GET', `/api/meetings/${code}/attendance/export/?format=csv`)).blob(),
};

export const iceApi = {
  get: async (): Promise<IceServer[]> => (await get<{ ice_servers: IceServer[] }>('/api/ice-servers/', { auth: false })).ice_servers,
};

export interface NoteRow {
  id: number;
  ciphertext: string;
  nonce: string;
  pinned: boolean;
  created_at: string;
  updated_at: string;
}
export const notesApi = {
  list: () => get<NoteRow[]>('/api/notes/'),
  create: (b: { ciphertext: string; nonce: string; pinned?: boolean }) => post<NoteRow>('/api/notes/', b),
  update: (id: number, b: { ciphertext?: string; nonce?: string; pinned?: boolean }) => patch<NoteRow>(`/api/notes/${id}/`, b),
  remove: (id: number) => del(`/api/notes/${id}/`),
  removeAll: () => del('/api/notes/'),
};

export interface AiProvider { id: string; label: string; model: string | null; available: boolean }
export interface AiQuota { limit: number; used: number; resets_at: string }
export interface AiConfig { providers: AiProvider[]; default_provider: string | null; quota: AiQuota; encrypted: boolean }
export interface AiProfile { memory: string; memory_enabled: boolean; instructions: string; default_provider: string | null }
export interface AiThread { id: number; title: string; provider: string | null; created_at: string; updated_at: string }
export interface AiMessage { id: number; thread_id: number; role: 'user' | 'assistant'; content: string; provider: string | null; model: string | null; created_at: string }
export interface AiSendResult { user_message: AiMessage; assistant_message: AiMessage; thread: AiThread; quota: AiQuota }
export const aiApi = {
  config: () => get<AiConfig>('/api/assistant/config/'),
  profile: () => get<AiProfile>('/api/assistant/profile/'),
  saveProfile: (b: Partial<Omit<AiProfile, 'default_provider'>> & { default_provider?: string | null }) => patch<AiProfile>('/api/assistant/profile/', b),
  threads: () => get<AiThread[]>('/api/assistant/threads/'),
  create: (b: { title?: string; provider?: string }) => post<AiThread>('/api/assistant/threads/', b),
  thread: (id: number) => get<AiThread & { messages: AiMessage[] }>(`/api/assistant/threads/${id}/`),
  rename: (id: number, title: string) => patch<AiThread>(`/api/assistant/threads/${id}/`, { title }),
  remove: (id: number) => del(`/api/assistant/threads/${id}/`),
  removeAll: () => del('/api/assistant/threads/'),
  send: (id: number, content: string, provider?: string) => post<AiSendResult>(`/api/assistant/threads/${id}/messages/`, { content, ...(provider ? { provider } : {}) }),
};

export interface MeetingSummary { summary: string; generated_at: string | null; provider: string | null; transcript_on: boolean; lines: number; truncated?: boolean }

export const spacesApi = {
  list: () => get<Space[]>('/api/spaces/'),
  create: (b: { kind: 'community' | 'channel'; name: string; description?: string; is_public?: boolean }) => post<Space>('/api/spaces/', b),
  discover: (q: string) => get<SpacePreview[]>(`/api/spaces/discover/?q=${encodeURIComponent(q)}`),
  get: (id: number) => get<Space>(`/api/spaces/${id}/`),
  update: (id: number, b: Partial<Pick<Space, 'name' | 'description' | 'is_public' | 'comments_on'>>) => patch<Space>(`/api/spaces/${id}/`, b),
  remove: (id: number) => del(`/api/spaces/${id}/`),
  image: (id: number, kind: 'avatar' | 'banner', file: File) => { const fd = new FormData(); fd.append('file', file); return post<Space>(`/api/spaces/${id}/image/${kind}/`, fd); },
  removeImage: (id: number, kind: 'avatar' | 'banner') => del<Space>(`/api/spaces/${id}/image/${kind}/`),
  preview: (code: string) => get<SpacePreview>(`/api/spaces/join/${encodeURIComponent(code)}/`),
  joinByCode: (code: string) => post<Space>(`/api/spaces/join/${encodeURIComponent(code)}/`),
  joinPublic: (id: number) => post<Space>(`/api/spaces/${id}/join/`),
  leave: (id: number) => post<void>(`/api/spaces/${id}/leave/`),
  resetInvite: (id: number) => post<{ invite_code: string }>(`/api/spaces/${id}/invite/reset/`),
  members: (id: number) => get<SpaceMemberRow[]>(`/api/spaces/${id}/members/`),
  addMembers: (id: number, user_ids: number[]) => post<{ added: number[] }>(`/api/spaces/${id}/members/`, { user_ids }),
  setRole: (id: number, uid: number, role: Exclude<SpaceRole, 'owner'>) => patch<SpaceMemberRow>(`/api/spaces/${id}/members/${uid}/`, { role }),
  removeMember: (id: number, uid: number) => del(`/api/spaces/${id}/members/${uid}/`),
  posts: (id: number, before?: number) => get<{ posts: SpacePost[]; has_more: boolean; pinned: SpacePost | null }>(`/api/spaces/${id}/posts/${before ? `?before=${before}` : ''}`),
  post: (id: number, body: PostBody) => post<SpacePost>(`/api/spaces/${id}/posts/`, body),
  mentionables: (id: number, postId?: number) => get<Mentionable[]>(`/api/spaces/${id}/mentionables/${postId ? `?post=${postId}` : ''}`),
  editPost: (id: number, pid: number, b: { text?: string; pinned?: boolean }) => patch<SpacePost>(`/api/spaces/${id}/posts/${pid}/`, b),
  deletePost: (id: number, pid: number) => del(`/api/spaces/${id}/posts/${pid}/`),
  react: (id: number, pid: number, emoji: string | null) => put<{ reactions: Record<string, number>; my_reaction: string | null }>(`/api/spaces/${id}/posts/${pid}/reaction/`, { emoji }),
  comments: (id: number, pid: number) => get<SpaceComment[]>(`/api/spaces/${id}/posts/${pid}/comments/`),
  comment: (id: number, pid: number, body: PostBody) => post<SpaceComment>(`/api/spaces/${id}/posts/${pid}/comments/`, body),
  deleteComment: (id: number, cid: number) => del(`/api/spaces/${id}/comments/${cid}/`),
  read: (id: number) => post<void>(`/api/spaces/${id}/read/`),
};

export const socialApi = {
  me: () => get<SocialProfileT>('/api/social/me/'),
  updateMe: (b: { is_private?: boolean; handle?: string; banner?: string; banner_media?: number | null }) => patch<SocialProfileT>('/api/social/me/', b),
  feed: (tab: 'foryou' | 'following' | 'mentions', before?: number | null) => get<SocialPage>(`/api/social/feed/?tab=${tab}${before ? `&before=${before}` : ''}`),
  post: (body: PostBody, parent_id?: number) => post<SocialPostT>('/api/social/posts/', { ...body, ...(parent_id ? { parent_id } : {}) }),
  mentionables: (q: string) => get<Mentionable[]>(`/api/social/mentionables/?q=${encodeURIComponent(q)}`),
  thread: (id: number | string) => get<SocialThread>(`/api/social/posts/${encodeURIComponent(String(id))}/`),
  remove: (id: number) => del(`/api/social/posts/${id}/`),
  like: (id: number, on: boolean) => (on ? put<{ like_count: number; liked: boolean }>(`/api/social/posts/${id}/like/`) : del<{ like_count: number; liked: boolean }>(`/api/social/posts/${id}/like/`)),
  profile: (handle: string) => get<SocialProfileT>(`/api/social/people/${encodeURIComponent(handle)}/`),
  profilePosts: (handle: string, tab: 'posts' | 'replies', before?: number | null) =>
    get<SocialPage>(`/api/social/people/${encodeURIComponent(handle)}/posts/?tab=${tab}${before ? `&before=${before}` : ''}`),
  follow: (id: number) => put<{ relationship: SocialRel }>(`/api/social/follow/${id}/`),
  unfollow: (id: number) => del<{ relationship: SocialRel }>(`/api/social/follow/${id}/`),
  requests: () => get<SocialUser[]>('/api/social/requests/'),
  answer: (id: number, accept: boolean) => post<void>(`/api/social/requests/${id}/`, { accept }),
  suggestions: () => get<SocialPerson[]>('/api/social/suggestions/'),
  search: (q: string) => get<SocialPerson[]>(`/api/social/search/?q=${encodeURIComponent(q)}`),
};

export const postsApi = {
  upload: (file: File) => {
    const f = new FormData();
    f.append('file', file);
    return post<PostMediaT>('/api/posts/media/', f);
  },
  vote: (pollId: number, options: number[]) => post<PostPollT>(`/api/posts/polls/${pollId}/vote/`, { options }),
};
