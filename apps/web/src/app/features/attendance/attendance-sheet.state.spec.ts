import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Subject, of } from 'rxjs';
import type { AttendanceSheet, AttendanceSheetRow, RejectedMark, SaveAttendanceRequest, SaveAttendanceResponse } from '@ecms/shared';
import { AttendanceSheetState, isTransientSaveError, retryDelay, type AttendanceSheetApi } from './attendance-sheet.state';

const SHEET: AttendanceSheet = {
  session: {
    id: 5, groupId: 1, groupName: 'G', subject: null, teacher: null, room: null, date: '2026-10-03', startTime: '16:00:00', endTime: '18:00:00',
    state: 'scheduled', enrolled: 2, present: 0, absent: 0, color: null, topic: null, startsAt: '2026-10-03T13:00:00Z', lateAfterMin: 10,
    parallel: [],
  },
  rows: [1, 2].map((id) => ({
    studentId: id, code: `S${id}`, name: `Student ${id}`, nameAr: `طالب ${id}`, phone: null, guardianPhone: null, enrollmentId: id, status: null, note: null,
    checkInAt: null, balanceDue: 0, guest: false,
  })),
};

const httpError = (status: number, code?: string) => ({ status, error: code ? { code, message: { ar: 'x', en: 'x' } } : null });

/** api fake: every PUT is answered by hand */
function harness(opts: { user?: () => unknown } = {}) {
  const rejectedCalls: { rejected: readonly RejectedMark[]; rows: readonly AttendanceSheetRow[] }[] = [];
  const puts: { sessionId: number; body: SaveAttendanceRequest; res: Subject<SaveAttendanceResponse> }[] = [];
  const api: AttendanceSheetApi = {
    sheet: () => of(structuredClone(SHEET)),
    save: (sessionId, body) => {
      const res = new Subject<SaveAttendanceResponse>();
      puts.push({ sessionId, body, res });
      return res;
    },
  };
  const failed: unknown[] = [];
  const state = new AttendanceSheetState({
    api, onSaveFailed: (e) => failed.push(e), currentUser: opts.user, onRejected: (rejected, rows) => rejectedCalls.push({ rejected, rows }),
  });
  state.load(5);
  const ok = (i: number, rejected: RejectedMark[] = []) => {
    puts[i]!.res.next({ saved: 1, charged: 0, rejected });
    puts[i]!.res.complete();
  };
  const fail = (i: number, e: unknown) => puts[i]!.res.error(e);
  return { state, puts, failed, ok, fail, rejectedCalls };
}

describe('attendance autosave (#33)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('stops after a permanent error (409 session_cancelled) instead of retrying every 5 s', () => {
    const { state, puts, failed, fail } = harness();
    state.mark(1, 'present');
    vi.advanceTimersByTime(1000);
    expect(puts).toHaveLength(1);

    fail(0, httpError(409, 'session_cancelled'));
    vi.advanceTimersByTime(10 * 60_000);
    expect(puts).toHaveLength(1); // no retry loop
    expect(failed).toHaveLength(1); // surfaced once
    expect(state.retrying()).toBe(false);
    expect(state.locked()).toBe(true); // the sheet now shows the session as cancelled
    expect(state.state()).toBe('dirty'); // not «retrying»: unsaved, the user can save manually
  });

  it('other 4xx are permanent too; 0 / 408 / 429 / 5xx are transient', () => {
    for (const s of [400, 401, 403, 404, 409, 422]) expect(isTransientSaveError(httpError(s))).toBe(false);
    for (const s of [0, 408, 429, 500, 502, 503]) expect(isTransientSaveError(httpError(s))).toBe(true);
    expect(isTransientSaveError(new Error('bug'))).toBe(false);
  });

  it('retries a transient failure with back-off and recovers', () => {
    const { state, puts, failed, ok, fail } = harness();
    state.mark(1, 'present');
    vi.advanceTimersByTime(1000);
    fail(0, httpError(0));
    expect(state.state()).toBe('error');
    vi.advanceTimersByTime(retryDelay(1) - 1);
    expect(puts).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(puts).toHaveLength(2);
    fail(1, httpError(503));
    vi.advanceTimersByTime(retryDelay(2));
    expect(puts).toHaveLength(3);
    ok(2);
    expect(state.state()).toBe('saved');
    expect(state.dirtyCount()).toBe(0);
    expect(failed).toHaveLength(0);
    expect(retryDelay(10)).toBe(30_000);
  });

  it('destroy stops the retry loop: no request after the page is gone', () => {
    const { state, puts, fail } = harness();
    state.mark(1, 'present');
    vi.advanceTimersByTime(1000);
    fail(0, httpError(0)); // offline → retry scheduled
    state.dispose(); // user leaves the page
    // the pending marks are sent once on the way out…
    expect(puts).toHaveLength(2);
    fail(1, httpError(0));
    // …and never again
    vi.advanceTimersByTime(60 * 60_000);
    expect(puts).toHaveLength(2);
  });

  it('a save in flight at destroy that fails is not retried and is reported', () => {
    const { state, puts, failed, fail } = harness();
    state.mark(1, 'present');
    vi.advanceTimersByTime(1000);
    state.dispose(); // PUT still in flight
    expect(puts).toHaveLength(1);
    fail(0, httpError(502));
    vi.advanceTimersByTime(60 * 60_000);
    expect(puts).toHaveLength(1);
    expect(failed).toHaveLength(1);
  });

  it('marks changed during the last in-flight save are flushed once after destroy', () => {
    const { state, puts, ok } = harness();
    state.mark(1, 'present');
    vi.advanceTimersByTime(1000);
    state.mark(2, 'absent'); // while the first PUT is in flight
    state.dispose();
    ok(0);
    expect(puts).toHaveLength(2);
    expect(puts[1]!.body.marks).toEqual(expect.arrayContaining([expect.objectContaining({ studentId: 2, status: 'absent' })]));
    ok(1);
    vi.advanceTimersByTime(60_000);
    expect(puts).toHaveLength(2);
  });

  it('a permanently failed save is not resent on destroy', () => {
    const { state, puts, fail } = harness();
    state.mark(1, 'present');
    vi.advanceTimersByTime(1000);
    fail(0, httpError(403));
    state.dispose();
    vi.advanceTimersByTime(60_000);
    expect(puts).toHaveLength(1);
  });

  it('never sends marks after sign-out or with another user signed in', () => {
    let user: number | null = 7;
    const { state, puts } = harness({ user: () => user });
    state.mark(1, 'present');
    user = null; // logout cleared the session before the debounce fired
    vi.advanceTimersByTime(1000);
    expect(puts).toHaveLength(0);
    user = 8; // someone else signs in on this tab
    state.saveNow();
    state.dispose();
    vi.advanceTimersByTime(60_000);
    expect(puts).toHaveLength(0);
  });

  it('opening another sheet sends pending marks to their own session once, never to the new one', () => {
    const { state, puts, fail } = harness();
    state.mark(1, 'present');
    state.load(6); // before the 1 s debounce fired
    expect(puts.map((p) => p.sessionId)).toEqual([5]);
    fail(0, httpError(0));
    vi.advanceTimersByTime(60_000);
    expect(puts).toHaveLength(1);
    expect(state.sessionId()).toBe(6);
    expect(state.dirtyCount()).toBe(0);
  });

  it('after a permanent error, a new mark or «save now» tries again (once)', () => {
    const { state, puts, fail, ok } = harness();
    state.mark(1, 'present');
    vi.advanceTimersByTime(1000);
    fail(0, httpError(400));
    state.saveNow();
    expect(puts).toHaveLength(2);
    ok(1);
    expect(state.state()).toBe('saved');
    state.mark(2, 'late');
    vi.advanceTimersByTime(1000);
    expect(puts).toHaveLength(3);
  });
});

describe('saved absent marks (the WhatsApp link)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('an absent mark counts only once the server has it, and stops counting as soon as it changes', () => {
    const { state, puts, ok } = harness();
    expect([...state.savedAbsent()]).toEqual([]);
    state.mark(1, 'absent');
    expect([...state.savedAbsent()]).toEqual([]); // only marked here
    vi.advanceTimersByTime(1000);
    expect(puts).toHaveLength(1);
    expect([...state.savedAbsent()]).toEqual([]); // the save is in flight
    ok(0);
    expect([...state.savedAbsent()]).toEqual([1]);
    state.mark(1, 'present');
    expect([...state.savedAbsent()]).toEqual([]);
    state.mark(1, 'absent'); // back to absent, but not saved again yet
    expect([...state.savedAbsent()]).toEqual([]);
  });

  it('absent marks loaded with the sheet are saved', () => {
    const sheet: AttendanceSheet = { ...SHEET, rows: SHEET.rows.map((r) => ({ ...r, status: r.studentId === 2 ? 'absent' : 'present' })) };
    const state = new AttendanceSheetState({ api: { sheet: () => of(structuredClone(sheet)), save: () => of({ saved: 0, charged: 0, rejected: [] }) } });
    state.load(5);
    expect([...state.savedAbsent()]).toEqual([2]);
  });
});

describe('guests (a student from another group)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const guestRow = (id: number) => ({ ...SHEET.rows[0]!, studentId: id, code: `G${id}`, name: `Guest ${id}`, enrollmentId: null, guest: true });
  const before = new Date('2026-10-03T13:05:00Z'); // within lateAfterMin
  const after = new Date('2026-10-03T13:30:00Z');

  it('addGuest appends the row, checks it in like a scan and sends it with guestsConfirmed', () => {
    const { state, puts, ok } = harness();
    const r = state.addGuest(guestRow(9), ['not_enrolled', 'time_conflict'], before);
    expect(r).toMatchObject({ status: 'present', repeated: false });
    expect(state.rows().map((x) => x.studentId)).toEqual([1, 2, 9]);
    expect(state.guestWarnings().get(9)).toEqual(['not_enrolled', 'time_conflict']);
    expect(state.counts().present).toBe(1);
    vi.advanceTimersByTime(1000);
    expect(puts[0]!.body).toEqual({ marks: [{ studentId: 9, status: 'present', note: null }], guestsConfirmed: [9] });
    ok(0);
    // later saves of the whole sheet keep confirming the guest
    state.mark(1, 'absent');
    vi.advanceTimersByTime(1000);
    expect(puts[1]!.body.guestsConfirmed).toEqual([9]);
  });

  it('late after startsAt + lateAfterMin; a second add never duplicates the row nor downgrades the mark', () => {
    const { state } = harness();
    expect(state.addGuest(guestRow(9), [], after)).toMatchObject({ status: 'late', repeated: false });
    expect(state.addGuest(guestRow(9), [], after)).toMatchObject({ status: 'late', repeated: true });
    expect(state.rows().filter((x) => x.studentId === 9)).toHaveLength(1);
  });

  it('a member missing from the loaded sheet is added without guestsConfirmed', () => {
    const { state, puts } = harness();
    state.addGuest({ ...guestRow(7), guest: false }, [], before);
    expect(state.rows().map((x) => x.studentId)).toEqual([1, 2, 7]);
    expect(state.guestsConfirmed().size).toBe(0);
    vi.advanceTimersByTime(1000);
    expect(puts[0]!.body).toEqual({ marks: [{ studentId: 7, status: 'present', note: null }] });
  });

  it('opening another sheet flushes the guest to its own session, then forgets it', () => {
    const { state, puts } = harness();
    state.addGuest(guestRow(9), [], before);
    state.load(6);
    expect(puts[0]).toMatchObject({ sessionId: 5, body: { guestsConfirmed: [9] } });
    expect(state.guestsConfirmed().size).toBe(0);
    expect(state.guestWarnings().size).toBe(0);
  });
});

describe('rejected marks (the server saved the rest of the batch)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('drops the rejected mark, flags the row, tells once; the row takes no new mark and is never resent', () => {
    const { state, puts, ok, rejectedCalls } = harness();
    state.mark(1, 'present');
    state.mark(2, 'present');
    vi.advanceTimersByTime(1000);
    ok(0, [{ studentId: 2, code: 'guest_unconfirmed' }]);
    expect(state.status(2)).toBeNull();
    expect(state.status(1)).toBe('present');
    expect(state.dirtyCount()).toBe(0);
    expect(state.state()).toBe('saved');
    expect(state.rejected().get(2)).toBe('guest_unconfirmed');
    expect(rejectedCalls).toEqual([{ rejected: [{ studentId: 2, code: 'guest_unconfirmed' }], rows: [expect.objectContaining({ studentId: 2 })] }]);

    state.mark(2, 'late');
    expect(state.status(2)).toBeNull();
    expect(state.scan('S2')).toBeNull(); // the page runs the guest check for it instead
    state.markAllPresent();
    vi.advanceTimersByTime(1000);
    expect(puts).toHaveLength(1); // nothing new to send: 1 was already present
    state.mark(1, 'late');
    vi.advanceTimersByTime(1000);
    expect(puts[1]!.body.marks.map((m) => m.studentId)).toEqual([1]);
  });

  it('confirming the rejected row as a guest clears the flag, makes it a guest row and sends guestsConfirmed', () => {
    const { state, puts, ok } = harness();
    state.mark(2, 'present');
    vi.advanceTimersByTime(1000);
    ok(0, [{ studentId: 2, code: 'guest_unconfirmed' }]);
    const r = state.addGuest({ ...SHEET.rows[1]!, guest: true }, ['inactive_member'], new Date('2026-10-03T13:05:00Z'));
    expect(r).toMatchObject({ status: 'present', repeated: false });
    expect(state.rejected().size).toBe(0);
    expect(state.rows().find((x) => x.studentId === 2)).toMatchObject({ guest: true });
    expect(state.rows()).toHaveLength(2);
    vi.advanceTimersByTime(1000);
    expect(puts[1]!.body).toEqual({ marks: [{ studentId: 2, status: 'present', note: null }], guestsConfirmed: [2] });
  });

  it('a confirmed guest refused as archived is no longer sent as confirmed', () => {
    const { state, puts, ok } = harness();
    state.addGuest({ ...SHEET.rows[0]!, studentId: 9, code: 'G9', guest: true, enrollmentId: null }, [], new Date('2026-10-03T13:05:00Z'));
    vi.advanceTimersByTime(1000);
    expect(puts[0]!.body.guestsConfirmed).toEqual([9]);
    ok(0, [{ studentId: 9, code: 'student_archived' }]);
    expect(state.guestsConfirmed().size).toBe(0);
    expect(state.rejected().get(9)).toBe('student_archived');
  });
});

describe('switching sheets', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('forgets the previous roster at once: a scan before the new sheet arrives marks nothing and sends nothing to it', () => {
    const puts: { sessionId: number; body: SaveAttendanceRequest }[] = [];
    const sheets = new Map<number, Subject<AttendanceSheet>>();
    const state = new AttendanceSheetState({
      api: {
        sheet: (id) => {
          if (id === 5) return of(structuredClone(SHEET));
          const s = new Subject<AttendanceSheet>();
          sheets.set(id, s);
          return s;
        },
        save: (sessionId, body) => {
          puts.push({ sessionId, body });
          return new Subject<SaveAttendanceResponse>();
        },
      },
    });
    state.load(5);
    state.mark(1, 'present');
    state.load(6); // slow
    expect(puts).toEqual([{ sessionId: 5, body: { marks: [{ studentId: 1, status: 'present', note: null }] } }]);
    expect(state.sheet()).toBeNull();
    expect(state.marks()).toEqual({});
    expect(state.dirtyCount()).toBe(0);
    expect(state.scan('S1')).toBeNull();
    state.markAllPresent();
    vi.advanceTimersByTime(5000);
    expect(puts).toHaveLength(1);
    sheets.get(6)!.next({ ...structuredClone(SHEET), session: { ...SHEET.session, id: 6 } });
    expect(state.rows()).toHaveLength(2);
    expect(state.status(1)).toBeNull();
  });
});
