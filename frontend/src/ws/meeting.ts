import { ReconnectingSocket } from './reconnecting';
import type { MeetingFrame } from './types';
import type { Stroke, WbAction } from '../api/types';

export type MeetingOut =
  | { type: 'heartbeat' }
  | { type: 'hand.raise' }
  | { type: 'hand.lower'; user_id?: number }
  | { type: 'signal'; to_user_id: number; kind: 'offer' | 'answer' | 'ice'; data: Record<string, unknown> }
  | { type: 'media.state'; audio: boolean; video: boolean }
  | { type: 'screenshare.state'; sharing: boolean }
  | { type: 'chat'; text: string }
  | { type: 'whiteboard.update'; action: WbAction; stroke?: Stroke; id?: string }
  | { type: 'host.mute' | 'host.remove' | 'host.admit' | 'host.deny'; user_id: number }
  | { type: 'host.lock'; locked: boolean }
  | { type: 'host.role'; user_id: number; role: 'cohost' | 'participant' }
  | { type: 'host.end' }
  | { type: 'caption'; text: string; final: boolean }
  | { type: 'captions.set'; on: boolean }
  | { type: 'host.transcript'; on: boolean }
  | { type: 'host.breakout.start'; rooms: string[]; assign?: Record<string, number | null> }
  | { type: 'host.breakout.move'; user_id: number; room: string }
  | { type: 'host.breakout.end' }
  | { type: 'host.record'; on: boolean }
  | { type: 'host.screen'; user_id: number; allow: boolean }
  | { type: 'host.screen.request'; user_id: number }
  | { type: 'host.screen.stop'; user_id: number }
  | { type: 'notes.add'; text: string }
  | { type: 'notes.edit'; id: number; text: string }
  | { type: 'notes.delete'; id: number }
  | { type: 'host.notes_lock'; locked: boolean }
  | { type: 'host.stage'; user_id: number; on: boolean };

export type MeetingSocket = ReconnectingSocket<MeetingFrame, MeetingOut>;
export function createMeetingSocket(code: string): MeetingSocket {
  return new ReconnectingSocket<MeetingFrame, MeetingOut>(`/ws/meeting/${encodeURIComponent(code)}/`, { type: 'heartbeat' }, 30000);
}
