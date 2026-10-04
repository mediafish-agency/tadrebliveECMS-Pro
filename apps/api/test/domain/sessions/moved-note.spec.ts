import { describe, expect, it } from 'vitest';
import { MOVED_NOTE, arTime12, movedNote } from '../../../src/modules/groups/sessions.js';

describe('moved-session note', () => {
  it('shows the new time on the 12-hour clock with ص/م', () => {
    expect(arTime12('16:00')).toBe('4:00 م');
    expect(arTime12('16:30:00')).toBe('4:30 م');
    expect(arTime12('09:05')).toBe('9:05 ص');
    expect(arTime12('00:15')).toBe('12:15 ص');
    expect(arTime12('12:00')).toBe('12:00 م');
    expect(arTime12('later')).toBe('later');
  });

  it('keeps the prefix that pruneFutureSessions matches', () => {
    const note = movedNote('2026-10-05', '16:00:00');
    expect(note.startsWith(MOVED_NOTE)).toBe(true);
    expect(note).toBe(`${MOVED_NOTE} ليوم 2026-10-05 الساعة 4:00 م`);
  });
});
