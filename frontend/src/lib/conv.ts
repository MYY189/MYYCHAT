import type { Conversation, Message, UserPublic } from '../api/types';
import type { DecMsg } from '../contexts/RealtimeContext';

export function peerOf(conv: Conversation, meId: number): UserPublic | null {
  if (conv.type !== 'direct') return null;
  return conv.members.find((m) => m.user.id !== meId)?.user ?? null;
}
export function convTitle(conv: Conversation, meId: number): string {
  if (conv.type === 'group') return conv.name || 'Group';
  return peerOf(conv, meId)?.name ?? 'Conversation';
}
export function convAvatar(conv: Conversation, meId: number): string | null {
  return conv.type === 'group' ? conv.avatar_url : peerOf(conv, meId)?.avatar_url ?? null;
}
export function memberName(conv: Conversation, id: number): string {
  return conv.members.find((m) => m.user.id === id)?.user.name ?? 'Someone';
}

export type Tick = 'sending' | 'failed' | 'sent' | 'delivered' | 'read';
export function tickFor(conv: Conversation, m: DecMsg | Message, meId: number): Tick {
  const pending = (m as DecMsg).pending;
  if (pending) return pending;
  if (m.id < 0) return 'sending';
  const others = conv.members.filter((x) => x.user.id !== meId);
  if (!others.length) return 'sent';
  const read = others.every((o) => (o.last_read_message_id ?? 0) >= m.id);
  if (read) return 'read';
  const delivered = others.every((o) => (o.last_delivered_message_id ?? 0) >= m.id);
  return delivered ? 'delivered' : 'sent';
}
