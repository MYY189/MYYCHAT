import type { PollState, ReactionRow, Breakouts, Conversation, Message, MeetingRole, Stroke, WbAction } from '../api/types';

export interface CallBase {
  call_id: string;
  from_user_id?: number;
  from_name?: string;
}
import type { SpacePost, SpaceComment, SpaceRole } from '../api/types';
export type ServerFrame =
  | { type: 'space.post' | 'space.post.updated'; post: SpacePost }
  | { type: 'space.post.deleted'; space_id: number; post_id: number }
  | { type: 'space.reaction'; space_id: number; post_id: number; reactions: Record<string, number> }
  | { type: 'space.comment'; space_id: number; comment: SpaceComment }
  | { type: 'space.comment.deleted'; space_id: number; post_id: number; comment_id: number }
  | { type: 'space.updated'; space_id: number; name: string; description: string; is_public: boolean; comments_on: boolean }
  | { type: 'space.role'; space_id: number; user_id: number; role: SpaceRole }
  | { type: 'space.removed'; space_id: number }
  | { type: 'notification.new'; notification: import('../api/notifications').NotifRow; unread: number }
  | { type: 'notification'; space_id: number | null; kind: string; text: string; post_id: number | null }
  | { type: 'message.new'; message: Message }
  | { type: 'message.ack'; client_id: string; message: Message }
  | { type: 'message.status'; conversation_id: number; user_id: number; last_delivered_message_id: number | null; last_read_message_id: number | null }
  | { type: 'message.deleted'; conversation_id: number; message_id: number }
  | { type: 'message.edited'; message: Message }
  | { type: 'reaction.updated'; conversation_id: number; message_id: number; reactions: ReactionRow[] }
  | { type: 'poll.updated'; conversation_id: number; message_id: number; poll: PollState }
  | { type: 'conversation.updated'; conversation: Conversation }
  | { type: 'typing'; conversation_id: number; user_id: number; is_typing: boolean }
  | { type: 'presence'; user_id: number; online: boolean; last_seen: string | null }
  | { type: 'pong' }
  | { type: 'error'; detail: string }
  | ({ type: 'call.invite'; video: boolean } & CallBase)
  | ({ type: 'call.accept' } & CallBase)
  | ({ type: 'call.reject' } & CallBase)
  | ({ type: 'call.offer'; sdp: string } & CallBase)
  | ({ type: 'call.answer'; sdp: string } & CallBase)
  | ({ type: 'call.ice'; candidate: RTCIceCandidateInit | null } & CallBase)
  | ({ type: 'call.end' } & CallBase)
  | ({ type: 'call.media'; audio: boolean; video: boolean; screen: boolean } & CallBase)
  | ({ type: 'call.whiteboard'; action: WbAction; stroke?: Stroke; id?: string } & CallBase)
  | ({ type: 'call.group'; code: string; title: string } & CallBase)
  | { type: 'call.unavailable'; call_id: string; to_user_id?: number; reason?: 'offline' | 'blocked'; group?: boolean };

export type ClientFrame =
  | { type: 'message.send'; conversation_id: number; msg_type: string; ciphertext: string; nonce: string; key_version: number; attachment_id: number | null; reply_to: number | null; client_id: string; poll?: { option_count: number; multiple: boolean; closes_at: string | null } }
  | { type: 'typing'; conversation_id: number; is_typing: boolean }
  | { type: 'message.read'; conversation_id: number; message_id: number }
  | { type: 'ping' }
  | { type: 'call.invite'; to_user_id: number; call_id: string; video: boolean }
  | { type: 'call.accept' | 'call.reject' | 'call.end'; to_user_id: number; call_id: string }
  | { type: 'call.offer' | 'call.answer'; to_user_id: number; call_id: string; sdp: string }
  | { type: 'call.ice'; to_user_id: number; call_id: string; candidate: RTCIceCandidateInit | null }
  | { type: 'call.media'; to_user_id: number; call_id: string; audio: boolean; video: boolean; screen: boolean }
  | { type: 'call.whiteboard'; to_user_id: number; call_id: string; action: WbAction; stroke?: Stroke; id?: string }
  | { type: 'call.group'; to_user_id: number; call_id: string; code: string; title: string };

export interface MeetingParticipant {
  /** Only people on stage send audio and video. Missing means on stage (older servers). */
  on_stage?: boolean;
  user_id: number;
  name: string;
  avatar_url: string | null;
  role: MeetingRole;
  audio: boolean;
  video: boolean;
  sharing: boolean;
  joined_at: string;
  hand_raised_at: string | null;
  room: string;
  can_share?: boolean;
}
export interface MeetNoteT { id: number; user_id: number; name: string; text: string; at: string; edited: boolean }
export type MeetingFrame =
  | { type: 'meeting.state'; you: { user_id: number; role: MeetingRole; admitted: boolean }; locked: boolean; participants: MeetingParticipant[]; waiting?: { user_id: number; name: string }[]; hands: number[]; whiteboard: Stroke[]; started_at: string | null; transcript_on: boolean; captions_on: boolean; breakouts: Breakouts; recording?: boolean; notes?: MeetNoteT[]; notes_locked?: boolean; max_stage?: number }
  | { type: 'participant.joined' | 'participant.updated'; participant: MeetingParticipant }
  | { type: 'participant.left'; user_id: number }
  | { type: 'hand.raised'; user_id: number; raised_at: string }
  | { type: 'hand.lowered'; user_id: number }
  | { type: 'signal'; from_user_id: number; kind: 'offer' | 'answer' | 'ice'; data: Record<string, unknown> }
  | { type: 'chat'; user_id: number; name: string; text: string; at: string }
  | { type: 'whiteboard.update'; action: WbAction; stroke?: Stroke; id?: string; user_id: number }
  | { type: 'waiting'; user_id: number; name: string }
  | { type: 'admitted' | 'denied' | 'muted' | 'removed' | 'ended' }
  | { type: 'locked'; locked: boolean }
  | { type: 'caption'; user_id: number; name: string; text: string; final: boolean; room: string; at: string }
  | { type: 'captions.state' | 'transcript.state'; on: boolean; by: string }
  | { type: 'breakout.state'; breakouts: Breakouts }
  | { type: 'recording.state'; on: boolean; by: string }
  | { type: 'screen.requested'; by: string }
  | { type: 'screen.stop'; by: string }
  | { type: 'notes.added' | 'notes.updated'; note: MeetNoteT }
  | { type: 'notes.removed'; id: number }
  | { type: 'notes.lock'; locked: boolean; by: string }
  | { type: 'error'; detail?: string };
