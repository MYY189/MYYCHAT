import { describe, expect, it } from 'vitest';
import { buildIcs, toLocalInput } from './spacesPro';

describe('buildIcs', () => {
  it('writes a valid single event with UTC times and escaped text', () => {
    const ics = buildIcs({ title: 'Lab, part 1; bring laptop', starts_at: '2026-11-10T09:00:00Z', ends_at: '2026-11-10T10:30:00Z', place: 'Room 4', link: 'https://x.test/m' }, 'u1@myy', new Date('2026-11-08T00:00:00Z'));
    expect(ics).toContain('BEGIN:VCALENDAR\r\n');
    expect(ics).toContain('DTSTART:20261110T090000Z');
    expect(ics).toContain('DTEND:20261110T103000Z');
    expect(ics).toContain('SUMMARY:Lab\\, part 1\\; bring laptop');
    expect(ics).toContain('LOCATION:Room 4');
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
  });
  it('defaults to one hour when there is no end', () => {
    const ics = buildIcs({ title: 'T', starts_at: '2026-11-10T09:00:00Z', ends_at: null, place: '', link: '' }, 'u', new Date(0));
    expect(ics).toContain('DTEND:20261110T100000Z');
  });
  it('formats a local input value', () => {
    expect(toLocalInput(new Date(2026, 10, 8, 7, 5))).toBe('2026-11-08T07:05');
  });
});
