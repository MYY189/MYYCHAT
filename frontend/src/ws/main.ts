import { ReconnectingSocket } from './reconnecting';
import type { ClientFrame, ServerFrame } from './types';

export type MainSocket = ReconnectingSocket<ServerFrame, ClientFrame>;
export function createMainSocket(): MainSocket {
  return new ReconnectingSocket<ServerFrame, ClientFrame>('/ws/', { type: 'ping' });
}
