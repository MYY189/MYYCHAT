import { get, post, del } from './client';

export type CallStatus = 'ringing' | 'answered' | 'missed' | 'declined' | 'busy' | 'cancelled' | 'failed';
export interface CallRow {
  id: number;
  direction: 'incoming' | 'outgoing';
  peer: { id: number; name: string; avatar_url: string | null };
  kind: 'audio' | 'video';
  status: CallStatus;
  /** True when the viewer was the callee and did not get to answer (missed or cancelled by the caller). */
  missed: boolean;
  started_at: string;
  answered_at: string | null;
  ended_at: string | null;
  duration_seconds: number | null;
}
export interface CallPage { results: CallRow[]; next_before: number | null; missed_count: number }

export const callsApi = {
  list: (missed: boolean, before?: number | null) =>
    get<CallPage>(`/api/calls/?${missed ? 'status=missed&' : ''}${before ? `before=${before}` : ''}`),
  missedCount: () => get<{ count: number }>('/api/calls/missed-count/'),
  seen: () => post<{ count: number }>('/api/calls/seen/'),
  remove: (id: number) => del(`/api/calls/${id}/`),
  clear: () => post<{ missed_count: number }>('/api/calls/clear/'),
};
