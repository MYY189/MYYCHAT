import { lsGet, lsSet } from './util';

const PREFIX = 'myy:safety:v1:';

/** What the QR code contains: the combined safety number without spaces. Both people see the same code. */
export const safetyPayload = (num: string): string => PREFIX + num.replace(/\s+/g, '');
export const fingerprintPayload = (num: string): string => 'myy:key:v1:' + num.replace(/\s+/g, '');

export type ScanVerdict = 'match' | 'mismatch' | 'foreign';
export function judgeScan(scanned: string, expected: string): ScanVerdict {
  if (scanned === expected) return 'match';
  return scanned.startsWith(PREFIX) ? 'mismatch' : 'foreign';
}

const verifiedKey = (me: number, peer: number) => `myy.verified.${me}.${peer}`;
/** Remember that the user compared this exact safety number. A key change makes the number differ, so it is no longer "verified". */
export const markVerified = (me: number, peer: number, num: string) => lsSet(verifiedKey(me, peer), num.replace(/\s+/g, ''));
export const isVerified = (me: number, peer: number, num: string): boolean => lsGet(verifiedKey(me, peer)) === num.replace(/\s+/g, '');
