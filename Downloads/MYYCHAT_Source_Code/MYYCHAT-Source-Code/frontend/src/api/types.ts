import type { KeyBackup, Wrapped } from '../lib/crypto';

export type Visibility = 'everyone' | 'contacts' | 'nobody';
export interface Privacy {
  find_by_phone: Visibility;
  find_by_email: Visibility;
  show_last_seen: boolean;
  read_receipts: boolean;
}
export interface Me {
  id: number;
  email: string;
  name: string;
  phone: string | null;
  phone_prompt_done: boolean;
  name_prompt_done: boolean;
  phone_verified: boolean;
  phone_required: boolean;
  about: string;
  avatar_url: string | null;
  privacy: Privacy;
  plan: 'free' | 'pro';
  limits: { max_meeting_participants: number; max_meeting_minutes: number };
  created_at: string;
}
export interface UserPublic {
  id: number;
  name: string;
  avatar_url: string | null;
  about: string;
  is_contact: boolean;
  email?: string;
  phone?: string;
}
export interface AuthConfig {
  google_client_id: string;
  max_devices?: number;
  captcha: { provider: 'builtin' | 'turnstile' | 'recaptcha'; site_key: string };
}
export interface AuthResult {
  access: string;
  user: Me;
  is_new?: boolean;
  max_devices?: number;
  signed_out_devices?: string[];
}
/** Answer to polling a QR link request. `approved` carries the sealed identity key (nacl.box) and a normal login. */
export type LinkPoll = { status: 'pending'; expires_in: number } | (AuthResult & { status: 'approved'; eph_public: string; nonce: string; box: string });
export interface LinkStart {
  code: string;
  poll_secret: string;
  expires_in: number;
}
export interface LinkPreview {
  device_label: string;
  public_key: string;
  ip: string | null;
  expires_in: number;
}
export interface SessionInfo {
  id: number;
  device: string;
  ip: string;
  created_at: string;
  last_used_at: string;
  current: boolean;
}
export interface ContactItem {
  user: UserPublic;
  created_at: string;
}

export type MsgType = 'text' | 'image' | 'file' | 'audio' | 'call' | 'system' | 'poll';
export interface PollState { option_count: number; multiple: boolean; closes_at: string | null; closed_at: string | null; votes: Record<string, number[]>; my_votes: number[] }
export interface ReactionRow { emoji: string; user_ids: number[] }
export interface AttachmentRef {
  id: number;
  url: string;
  size: number;
  mime: string;
}
export interface Message {
  id: number;
  conversation_id: number;
  sender_id: number;
  type: MsgType;
  ciphertext: string;
  nonce: string;
  key_version: number;
  attachment: AttachmentRef | null;
  reply_to: number | null;
  client_id: string | null;
  created_at: string;
  edited_at: string | null;
  deleted: boolean;
  /** Disappearing messages: when the server hides and purges this message. */
  expires_at?: string | null;
  reactions?: ReactionRow[];
  poll?: PollState | null;
}
export interface Member {
  user: UserPublic;
  role: 'admin' | 'moderator' | 'member';
  /** Moderation mute (cannot send until). */
  muted_until?: string | null;
  wrapped_keys: Record<string, Wrapped>;
  last_read_message_id: number | null;
  last_delivered_message_id: number | null;
}
export interface Conversation {
  id: number;
  type: 'direct' | 'group';
  name: string | null;
  avatar_url: string | null;
  banner_url?: string | null;
  key_version: number;
  members: Member[];
  last_message: Message | null;
  unread_count: number;
  muted: boolean;
  pinned: boolean;
  archived: boolean;
  updated_at: string;
  // Groups upgrade (plain-text group metadata, set by admins)
  description?: string;
  rules?: string;
  welcome_message?: string;
  join_mode?: 'open' | 'approval';
  slow_mode_seconds?: number;
  disappear_ttl?: number;
  my_role?: 'admin' | 'moderator' | 'member' | null;
  /** Admins only. */
  invite_code?: string | null;
  /** Admins and moderators only. */
  pending_requests?: number;
}
export interface GroupJoinPreview {
  name: string;
  description: string;
  member_count: number;
  join_mode: 'open' | 'approval';
  is_member: boolean;
  conversation_id: number | null;
  request_status: 'pending' | 'approved' | 'denied' | null;
}
export interface GroupJoinRequestRow { id: number; user: UserPublic; status: string; created_at: string }
export interface GroupAuditRow {
  id: number;
  action: string;
  actor: { id: number; name: string } | null;
  target: { id: number; name: string } | null;
  detail: string;
  created_at: string;
}
export interface GroupReportRow {
  id: number;
  message_id: number;
  sender_id: number;
  reporter: { id: number; name: string };
  reason: string;
  created_at: string;
  resolved: boolean;
}
export interface ScheduledMsg {
  id: number;
  conversation_id: number;
  ciphertext: string;
  nonce: string;
  key_version: number;
  send_at: string;
  created_at: string;
  status: 'pending' | 'delivered' | 'cancelled';
  error: string;
}
export interface MessagePage {
  results: Message[];
  has_more: boolean;
}
export interface KeysMe {
  public_key: string | null;
  backup: KeyBackup | null;
}

export interface MeetingSettings {
  waiting_room: boolean;
  allow_screen_share: 'all' | 'host';
  allow_whiteboard_edit: 'all' | 'host';
  attendance_threshold_pct: number;
  max_participants: number;
}
export type MeetingRole = 'host' | 'cohost' | 'participant';
export interface Meeting {
  id: number;
  code: string;
  title: string;
  host: UserPublic;
  status: 'scheduled' | 'live' | 'ended';
  scheduled_at: string | null;
  started_at: string | null;
  ended_at: string | null;
  settings: MeetingSettings;
  created_at: string;
  my_role: MeetingRole | null;
  link: string;
  transcript_on?: boolean;
  has_summary?: boolean;
}
export interface IceServer {
  urls: string | string[];
  username?: string;
  credential?: string;
}
export interface JoinResult {
  meeting: Meeting;
  role: MeetingRole;
  admitted: boolean;
  ice_servers: IceServer[];
}
export interface AttendanceRow {
  user: UserPublic;
  first_join: string;
  last_leave: string | null;
  total_seconds: number;
  percentage: number;
  sessions: number;
  status: 'present' | 'partial' | 'absent';
  hand_raises: number;
}
export interface AttendanceReport {
  meeting: Meeting;
  duration_seconds: number;
  threshold_pct: number;
  rows: AttendanceRow[];
}

export interface Stroke {
  id: string;
  user_id: number;
  tool: 'pen' | 'line' | 'rect' | 'ellipse' | 'text' | 'eraser';
  color: string;
  width: number;
  points?: [number, number][];
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  x2?: number;
  y2?: number;
  text?: string;
  size?: number;
}
export type WbAction = 'add' | 'remove' | 'clear';

export interface BreakoutRoom { id: string; name: string }
export interface Breakouts { active: boolean; rooms: BreakoutRoom[]; assign: Record<string, string> }
export const NO_BREAKOUTS: Breakouts = { active: false, rooms: [], assign: {} };

/* ---- communities and channels ---- */
export type SpaceKind = 'community' | 'channel';
export type SpaceRole = 'owner' | 'admin' | 'member';
export interface Space {
  id: number; kind: SpaceKind; name: string; description: string; is_public: boolean; comments_on: boolean;
  my_role: SpaceRole; member_count: number; unread: number; last_post: { text: string; at: string } | null;
  created_at: string; invite_code?: string; avatar_url?: string | null; banner_url?: string | null;
}
export interface SpacePreview { id: number; kind: SpaceKind; name: string; description: string; member_count: number; is_public: boolean; joined?: boolean; avatar_url?: string | null }
export interface SpacePost {
  id: number; code?: string; space_id: number; text: string; author: string | null; created_at: string; edited_at: string | null;
  pinned: boolean; reactions: Record<string, number>; my_reaction: string | null; comments: number;
  media: PostMediaT[]; mentions: MentionT[]; poll: PostPollT | null;
}
export interface SpaceMemberRow { user_id: number; name: string; avatar_url: string | null; role: SpaceRole; joined_at: string; email: string; phone?: string }
export interface SpaceComment { id: number; post_id: number; user_id: number; name: string; text: string; created_at: string; media: PostMediaT[]; mentions: MentionT[] }
export interface MentionT { id: number; name: string; handle?: string }
export interface PostMediaT { id: number; url: string; kind: 'image' | 'video' | 'audio' | 'file'; mime: string; name: string; size: number }
export interface PostPollT { id: number; question: string; multiple: boolean; closes_at: string | null; closed: boolean; options: { text: string; votes: number }[]; voters: number; my_votes: number[] }
export interface PostBody { text: string; media?: number[]; mentions?: { id: number }[]; poll?: { question: string; options: string[]; multiple: boolean; closes_at: string | null } }
export interface Mentionable { id: number; name: string; avatar_url?: string | null; handle?: string }

export type SocialRel = 'self' | 'none' | 'requested' | 'following';
export interface SocialUser { id: number; name: string; avatar_url: string | null; handle: string; is_private: boolean }
export interface SocialPerson extends SocialUser { relationship?: SocialRel; reason?: string }
export interface SocialProfileT extends SocialUser {
  about: string; banner?: { style: string; image: string | null }; relationship: SocialRel; can_view: boolean; followers: number; following: number; posts: number | null; follows_you: boolean;
  pending_requests?: number;
}
export interface SocialPostT {
  id: number; code?: string; author: SocialUser; text: string; created_at: string; parent_id: number | null;
  like_count: number; reply_count: number; liked: boolean; mine: boolean;
  media: PostMediaT[]; mentions: MentionT[]; poll: PostPollT | null;
}
export interface SocialPage { posts: SocialPostT[]; next: number | null }
export interface SocialThread { parents: SocialPostT[]; post: SocialPostT; replies: SocialPostT[] }
