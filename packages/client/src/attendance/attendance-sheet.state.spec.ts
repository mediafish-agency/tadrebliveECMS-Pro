import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Subject, of } from 'rxjs';
import type {
  AttendanceSheet, AttendanceSheetRow, KeptMark, MarkRejected, RejectedMark, SaveAttendanceRequest, SaveAttendanceResponse, SavedSessionMarks,
} from '@ecms/shared';
import { AttendanceSheetState, isTransientSaveError, retryDelay, scanCodeForms, type AttendanceSheetApi } from './attendance-sheet.state';

const SHEET: AttendanceSheet = {
  session: {
    id: 5, groupId: 1, groupName: 'G', subject: null, teacher: null, room: null, date: '2026-10-03', startTime: '16:00:00', endTime: '18:00:00',
    state: 'scheduled', enrolled: 2, present: 0, absent: 0, color: null, topic: null, startsAt: '2026-10-03T13:00:00Z', lateAfterMin: 10,
    parallel: [], lessonNo: null, suggestedLessonNo: null,
    marks: { recitation: { enabled: true, max: 10 }, homework: { enabled: true, max: 10 } },
  },
  rows: [1, 2].map((id) => ({
    studentId: id, code: `S${id}`, name: `Student ${id}`, nameAr: `طالب ${id}`, phone: null, guardianPhone: null, enrollmentId: id, status: null, note: null,
    checkInAt: null, balanceDue: 0, guest: false,
  })),
};

const httpError = (status: number, code?: string) => ({ status, error: code ? { code, message: { ar: 'x', en: 'x' } } : null });

/** api fake: every PUT is answered by hand */
function harness(opts: { user?: () => unknown; sheet?: AttendanceSheet } = {}) {
  const rejectedCalls: { rejected: readonly RejectedMark[]; rows: readonly AttendanceSheetRow[] }[] = [];
  const puts: { sessionId: number; body: SaveAttendanceRequest; res: Subject<SaveAttendanceResponse> }[] = [];
  const deletes: { sessionId: number; studentId: number; res: Subject<null> }[] = [];
  const api: AttendanceSheetApi = {
    sheet: () => of(structuredClone(opts.sheet ?? SHEET)),
    save: (sessionId, body) => {
      const res = new Subject<SaveAttendanceResponse>();
      puts.push({ sessionId, body, res });
      return res;
    },
    setLesson: () => of({ lessonNo: null, topic: null, suggestedLessonNo: null, coverage: [] }),
    removeGuest: (sessionId, studentId) => {
      const res = new Subject<null>();
      deletes.push({ sessionId, studentId, res });
      return res;
    },
  };
  const failed: unknown[] = [];
  const keptCalls: { kept: readonly KeptMark[]; rows: readonly AttendanceSheetRow[] }[] = [];
  const state = new AttendanceSheetState({
    api, onSaveFailed: (e) => failed.push(e), currentUser: opts.user, onRejected: (rejected, rows) => rejectedCalls.push({ rejected, rows }),
    onMarksRejected: (rejected) => marksRejectedCalls.push(rejected), onKept: (kept, rows) => keptCalls.push({ kept, rows }),
  });
  state.load(5);
  const marksRejectedCalls: (readonly MarkRejected[])[] = [];
  const ok = (i: number, rejected: RejectedMark[] = [], extra: { savedMarks?: SavedSessionMarks[]; marksRejected?: MarkRejected[] } = {}) => {
    puts[i]!.res.next({ saved: 1, charged: 0, rejected, marksRejected: extra.marksRejected ?? [], savedMarks: extra.savedMarks ?? [] });
    puts[i]!.res.complete();
  };
  const fail = (i: number, e: unknown) => puts[i]!.res.error(e);
  /** answer PUT i with marks the server kept (another device marked those students since the sheet was loaded) */
  const okKept = (i: number, kept: KeptMark[], savedMarks: SavedSessionMarks[] = [], marksRejected: MarkRejected[] = []) => {
    puts[i]!.res.next({ saved: puts[i]!.body.marks.length - kept.length, charged: 0, rejected: [], marksRejected, savedMarks, kept });
    puts[i]!.res.complete();
  };
  return { state, puts, deletes, failed, ok, okKept, fail, rejectedCalls, marksRejectedCalls, keptCalls };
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
    const state = new AttendanceSheetState({ api: { sheet: () => of(structuredClone(sheet)), save: () => of({ saved: 0, charged: 0, rejected: [] }), removeGuest: () => of(null),
      setLesson: () => of({ lessonNo: null, topic: null, suggestedLessonNo: null, coverage: [] }) } });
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
    expect(puts[0]!.body).toEqual({ marks: [{ studentId: 9, status: 'present', mode: 'checkIn' }], guestsConfirmed: [9] });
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
    expect(puts[0]!.body).toEqual({ marks: [{ studentId: 7, status: 'present', mode: 'checkIn' }] });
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
    expect(puts[1]!.body).toEqual({ marks: [{ studentId: 2, status: 'present', mode: 'checkIn' }], guestsConfirmed: [2] });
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
        removeGuest: () => of(null),
        setLesson: () => of({ lessonNo: null, topic: null, suggestedLessonNo: null, coverage: [] }),
      },
    });
    state.load(5);
    state.mark(1, 'present');
    state.load(6); // slow
    expect(puts).toEqual([{ sessionId: 5, body: { marks: [{ studentId: 1, status: 'present', mode: 'set' }] } }]);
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

describe('taking a guest off the sheet', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const at = new Date('2026-10-03T13:05:00Z');
  const guest = (id: number) => ({ ...SHEET.rows[0]!, studentId: id, code: `G${id}`, name: `Guest ${id}`, enrollmentId: null, guest: true });
  const flush = () => vi.advanceTimersByTimeAsync(0);

  it('an unsaved guest goes locally: row, mark, dirty, confirmation, warnings — nothing is sent', () => {
    const { state, puts } = harness();
    state.mark(1, 'present');
    state.addGuest(guest(9), ['not_enrolled'], at);
    expect(state.counts()).toMatchObject({ present: 2, unmarked: 1 });
    expect(state.isUnsavedGuest(9)).toBe(true);
    expect(state.isUnsavedGuest(1)).toBe(false); // a member, never removable
    expect(state.removeUnsavedGuest(9)).toBe(true);
    expect(state.rows().map((r) => r.studentId)).toEqual([1, 2]);
    expect(state.counts()).toMatchObject({ present: 1, unmarked: 1 });
    expect(state.guestsConfirmed().size).toBe(0);
    expect(state.guestWarnings().size).toBe(0);
    expect(state.dirty()).toEqual(new Set([1]));
    vi.advanceTimersByTime(1000);
    expect(puts[0]!.body).toEqual({ marks: [{ studentId: 1, status: 'present', mode: 'set' }] });
  });

  it('a guest refused by the server is unsaved too (its rejected flag goes with it)', () => {
    const { state, ok } = harness();
    state.addGuest(guest(9), [], at);
    vi.advanceTimersByTime(1000);
    ok(0, [{ studentId: 9, code: 'student_archived' }]);
    expect(state.removeUnsavedGuest(9)).toBe(true);
    expect(state.rejected().size).toBe(0);
  });

  it('a saved guest needs the server: waits for the save in flight, DELETEs, then drops the row and never resends it', async () => {
    const { state, puts, deletes, ok } = harness();
    state.addGuest(guest(9), [], at);
    vi.advanceTimersByTime(1000); // PUT 0 in flight carries the guest
    expect(state.isUnsavedGuest(9)).toBe(false);
    expect(state.removeUnsavedGuest(9)).toBe(false);
    const removed = state.removeSavedGuest(9);
    await flush();
    expect(deletes).toHaveLength(0); // not before the PUT is answered
    ok(0);
    await flush();
    expect(deletes).toEqual([expect.objectContaining({ sessionId: 5, studentId: 9 })]);
    // a mark made meanwhile is saved without the guest
    state.mark(1, 'late');
    vi.advanceTimersByTime(1000);
    expect(puts[1]!.body).toEqual({ marks: [{ studentId: 1, status: 'late', mode: 'set' }] });
    deletes[0]!.res.next(null);
    deletes[0]!.res.complete();
    await removed;
    expect(state.rows().map((r) => r.studentId)).toEqual([1, 2]);
    expect(state.status(9)).toBeNull();
    expect(state.guestsConfirmed().size).toBe(0);
  });

  it('pending marks are flushed first; a failed DELETE keeps the row and saves its mark again', async () => {
    const { state, puts, deletes, ok } = harness();
    state.addGuest(guest(9), [], at);
    vi.advanceTimersByTime(1000);
    ok(0);
    state.mark(2, 'absent'); // pending autosave
    const removed = state.removeSavedGuest(9).catch((e: unknown) => e);
    // flushed at once, without the guest being removed (nor its confirmation)
    expect(puts[1]!.body).toEqual({ marks: [{ studentId: 2, status: 'absent', mode: 'set' }] });
    ok(1);
    await flush();
    deletes[0]!.res.error(httpError(409, 'member_not_removable'));
    expect(await removed).toMatchObject({ status: 409 });
    expect(state.rows().map((r) => r.studentId)).toContain(9);
    vi.advanceTimersByTime(1000);
    expect(puts[2]!.body.marks.map((m) => m.studentId)).toContain(9);
  });
});

describe('lesson numbers: rows covered by another group\'s session of this lesson', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const coveredBy = { sessionId: 77, groupName: 'B', hidden: false, date: '2026-10-03', startTime: '12:00', lessonNo: 3 };
  /** students 1, 2 (members) and 3 (covered: attended lesson 3 in group B) */
  function coveredHarness(mark3: AttendanceSheetRow['status'] = null) {
    const puts: { body: SaveAttendanceRequest; res: Subject<SaveAttendanceResponse> }[] = [];
    const sheet: AttendanceSheet = structuredClone(SHEET);
    sheet.session.lessonNo = 3;
    sheet.rows.push({ ...sheet.rows[0]!, studentId: 3, code: 'S3', name: 'Student 3', status: mark3, coveredBy });
    const lessons: { lessonNo: number | null; topic?: string | null }[] = [];
    const state = new AttendanceSheetState({
      api: {
        sheet: () => of(structuredClone(sheet)),
        save: (_id, body) => {
          const res = new Subject<SaveAttendanceResponse>();
          puts.push({ body, res });
          return res;
        },
        removeGuest: () => of(null),
        setLesson: (_id, body) => {
          lessons.push(body);
          return of({ lessonNo: body.lessonNo, topic: body.topic ?? null, suggestedLessonNo: null, coverage: body.lessonNo ? [{ studentId: 2, coveredBy }] : [] });
        },
      },
    });
    state.load(5);
    return { state, puts, lessons };
  }

  it('counts a covered row in its own bucket; «الباقون غائبون» and «الكل حاضر» leave it covered', () => {
    const { state, puts } = coveredHarness();
    expect(state.display()[3]).toBe('covered');
    expect(state.counts()).toMatchObject({ covered: 1, unmarked: 2, absent: 0 });
    state.markRestAbsent();
    expect(state.counts()).toMatchObject({ covered: 1, absent: 2, unmarked: 0 });
    state.markAllPresent();
    expect(state.counts()).toMatchObject({ covered: 1, present: 2 });
    vi.advanceTimersByTime(1000);
    expect(puts[0]!.body.marks.map((m) => m.studentId).sort()).toEqual([1, 2]);
  });

  it('the status buttons still work: an own present wins; a stored absent shows as covered and is not offered on WhatsApp', () => {
    const { state } = coveredHarness('absent');
    expect(state.display()[3]).toBe('covered');
    expect(state.counts()).toMatchObject({ covered: 1, absent: 0 });
    expect(state.savedAbsent().has(3)).toBe(false);
    state.mark(3, 'present');
    expect(state.display()[3]).toBe('present');
    expect(state.counts()).toMatchObject({ covered: 0, present: 1 });
  });

  it('saveLesson sends the number (and title) and applies the new coverage', async () => {
    const { state, lessons } = coveredHarness();
    await state.saveLesson(4, 'الباب الثاني');
    expect(lessons).toEqual([{ lessonNo: 4, topic: 'الباب الثاني' }]);
    expect(state.sheet()!.session).toMatchObject({ lessonNo: 4, topic: 'الباب الثاني' });
    expect(state.display()).toMatchObject({ 1: null, 2: 'covered', 3: null });
    await state.saveLesson(null);
    expect(lessons[1]).toEqual({ lessonNo: null });
    expect(state.counts().covered).toBe(0);
  });
});

describe('session marks «التسميع» / «الواجب»', () => {
  // before the session starts: a score typed on an unmarked row checks the student in as present
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-03T12:00:00Z'));
  });
  afterEach(() => vi.useRealTimers());

  const saved = (studentId: number, r: number | null, h: number | null, max = 10): SavedSessionMarks => ({
    studentId, recitationScore: r, recitationMax: r === null ? null : max, homeworkScore: h, homeworkMax: h === null ? null : max,
  });

  it('a score on an unmarked row checks the student in (present, or late after the start) and sends only the boxes touched', () => {
    const { state, puts } = harness();
    vi.setSystemTime(new Date('2026-10-03T13:05:00Z'));
    expect(state.setScore(1, 'recitation', 8)).toBe(true);
    expect(state.status(1)).toBe('present');
    expect(state.score(1, 'recitation')).toBe(8);
    expect(state.scoreDirty()).toEqual(new Set(['1:recitation']));
    expect(state.dirtyCount()).toBe(1);
    // late: after startsAt + lateAfterMin (13:00 + 10 min)
    state.setScore(2, 'homework', 7, new Date('2026-10-03T13:30:00Z'));
    expect(state.status(2)).toBe('late');
    vi.advanceTimersByTime(1000);
    expect(puts).toHaveLength(1);
    expect(puts[0]!.body.marks).toEqual([
      { studentId: 1, status: 'present', mode: 'checkIn', recitation: 8 },
      { studentId: 2, status: 'late', mode: 'checkIn', homework: 7 },
    ]);
  });

  it('a saved box is not resent; a saved row is not sent again at all (the server keeps it as it is)', () => {
    const { state, puts, ok } = harness();
    state.setScore(1, 'recitation', 8);
    vi.advanceTimersByTime(1000);
    ok(0, [], { savedMarks: [saved(1, 8, null)] });
    expect(state.scoreDirty().size).toBe(0);
    expect(state.state()).toBe('saved');
    state.mark(2, 'present');
    vi.advanceTimersByTime(1000);
    expect(puts[1]!.body.marks).toEqual([{ studentId: 2, status: 'present', mode: 'set' }]);
  });

  it('a late answer never puts a score back on a row marked absent while that save was out', () => {
    const { state, puts, ok } = harness();
    state.setScore(1, 'recitation', 8);
    vi.advanceTimersByTime(1000);
    state.mark(1, 'absent'); // corrected while the save is in flight
    expect(state.score(1, 'recitation')).toBeNull();
    ok(0, [], { savedMarks: [saved(1, 8, null)] });
    expect(state.status(1)).toBe('absent');
    expect(state.score(1, 'recitation')).toBeNull();
    vi.advanceTimersByTime(1000);
    expect(puts[1]!.body.marks).toEqual([{ studentId: 1, status: 'absent', mode: 'set' }]);
    ok(1);
    // present again: the next answer fills the boxes as usual
    state.mark(1, 'present');
    vi.advanceTimersByTime(1000);
    ok(2, [], { savedMarks: [saved(1, null, 6)] });
    expect(state.score(1, 'homework')).toBe(6);
  });

  it('clearing a box sends null; a box changed while its save is in flight stays dirty and is sent again', () => {
    const { state, puts, ok } = harness();
    state.setScore(1, 'recitation', 8);
    vi.advanceTimersByTime(1000);
    state.setScore(1, 'recitation', 9); // typed while the first save is in flight
    ok(0, [], { savedMarks: [saved(1, 8, null)] });
    expect(state.score(1, 'recitation')).toBe(9); // never overwritten by the answer
    expect(state.scoreDirty()).toEqual(new Set(['1:recitation']));
    vi.advanceTimersByTime(1000);
    expect(puts[1]!.body.marks[0]).toMatchObject({ recitation: 9 });
    ok(1, [], { savedMarks: [saved(1, 9, null)] });
    state.setScore(1, 'recitation', null);
    vi.advanceTimersByTime(1000);
    expect(puts[2]!.body.marks[0]).toEqual({ studentId: 1, status: 'present', mode: 'ifUnmarked', recitation: null });
  });

  it('the answer refreshes the boxes nobody edits (another device, the copied maximum)', () => {
    const { state, ok } = harness();
    state.setScore(1, 'recitation', 8);
    vi.advanceTimersByTime(1000);
    ok(0, [], { savedMarks: [{ studentId: 1, recitationScore: 8, recitationMax: 20, homeworkScore: 6, homeworkMax: 20 }, saved(2, 5, null)] });
    expect(state.score(1, 'homework')).toBe(6);
    expect(state.scoreMax(1, 'recitation')).toBe(20);
    expect(state.score(2, 'recitation')).toBe(5);
    // a row without a score shows the center default
    expect(state.scoreMax(2, 'homework')).toBe(10);
  });

  it('absent / excused empties the boxes here and sends no score (the server clears them with the status)', () => {
    const { state, puts } = harness();
    state.setScore(1, 'recitation', 8);
    state.mark(1, 'absent');
    expect(state.score(1, 'recitation')).toBeNull();
    expect(state.scoreDirty().size).toBe(0);
    expect(state.canScore(1)).toBe(false);
    expect(state.setScore(1, 'homework', 5)).toBe(false);
    vi.advanceTimersByTime(1000);
    expect(puts[0]!.body.marks).toEqual([{ studentId: 1, status: 'absent', mode: 'set' }]);
  });

  it('a refused score takes the server value back, says why and tells once; editing the box clears the flag', () => {
    const { state, ok, marksRejectedCalls } = harness();
    state.setScore(1, 'recitation', 12);
    vi.advanceTimersByTime(1000);
    ok(0, [], { marksRejected: [{ studentId: 1, field: 'recitation', code: 'out_of_range' }], savedMarks: [saved(1, null, null)] });
    expect(state.score(1, 'recitation')).toBeNull();
    expect(state.scoreRejected().get('1:recitation')).toBe('out_of_range');
    expect(marksRejectedCalls).toHaveLength(1);
    state.setScore(1, 'recitation', 9);
    expect(state.scoreRejected().size).toBe(0);
  });

  it('savedResults: saved present / late rows with a saved score, nothing pending', () => {
    const { state, ok } = harness();
    state.setScore(1, 'recitation', 8);
    state.mark(2, 'present');
    expect(state.savedResults().size).toBe(0); // not saved yet
    vi.advanceTimersByTime(1000);
    ok(0, [], { savedMarks: [saved(1, 8, null), saved(2, null, null)] });
    expect([...state.savedResults()]).toEqual([[1, { recitation: { score: 8, max: 10 }, homework: null }]]);
    state.setScore(1, 'homework', 4); // pending again
    expect(state.savedResults().size).toBe(0);
  });

  it('a switched-off mark takes no score', () => {
    const { state } = harness();
    const sheet = state.sheet()!;
    state.sheet.set({ ...sheet, session: { ...sheet.session, marks: { recitation: { enabled: true, max: 10 }, homework: { enabled: false, max: 10 } } } });
    expect(state.setScore(1, 'homework', 5)).toBe(false);
    expect(state.status(1)).toBeNull();
  });
});

describe('only the rows changed here are sent (another device\'s marks stay safe)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-03T12:00:00Z'));
  });
  afterEach(() => vi.useRealTimers());

  /** loaded while student 1 was absent; 2 and 3 not marked yet */
  const LOADED: AttendanceSheet = {
    ...SHEET,
    rows: [1, 2, 3].map((id) => ({ ...SHEET.rows[0]!, studentId: id, code: `S${id}`, name: `Student ${id}`, status: id === 1 ? 'absent' as const : null })),
  };

  it('a row only loaded is never sent: its status may be stale (another device marked it present and typed a score)', () => {
    const { state, puts } = harness({ sheet: LOADED });
    state.mark(2, 'present');
    vi.advanceTimersByTime(1000);
    expect(puts[0]!.body.marks).toEqual([{ studentId: 2, status: 'present', mode: 'set' }]);
  });

  it('a score box changed on a row sends that row with its current status, nothing else', () => {
    const { state, puts, ok } = harness({ sheet: LOADED });
    state.mark(2, 'late');
    vi.advanceTimersByTime(1000);
    ok(0);
    state.setScore(2, 'homework', 7);
    vi.advanceTimersByTime(1000);
    expect(puts[1]!.body.marks).toEqual([{ studentId: 2, status: 'late', mode: 'ifUnmarked', homework: 7 }]);
  });

  it('«الكل حاضر» / «الباقون غائبون» send every row they changed', () => {
    const { state, puts, ok } = harness({ sheet: LOADED });
    state.markRestAbsent();
    vi.advanceTimersByTime(1000);
    expect(puts[0]!.body.marks.map((m) => [m.studentId, m.status])).toEqual([[2, 'absent'], [3, 'absent']]);
    ok(0);
    state.markAllPresent();
    vi.advanceTimersByTime(1000);
    expect(puts[1]!.body.marks.map((m) => [m.studentId, m.status])).toEqual([[1, 'present'], [2, 'present'], [3, 'present']]);
  });

  it('confirmed guests still go with every save, even when the guest row itself is unchanged', () => {
    const { state, puts, ok } = harness({ sheet: LOADED });
    state.addGuest({ ...SHEET.rows[0]!, studentId: 9, code: 'G9', name: 'Guest', guest: true, enrollmentId: null }, []);
    vi.advanceTimersByTime(1000);
    expect(puts[0]!.body).toMatchObject({ marks: [{ studentId: 9 }], guestsConfirmed: [9] });
    ok(0);
    state.mark(3, 'present');
    vi.advanceTimersByTime(1000);
    expect(puts[1]!.body).toEqual({ marks: [{ studentId: 3, status: 'present', mode: 'set' }], guestsConfirmed: [9] });
  });
});

describe('write modes and kept marks (the reception screen and the self check-in mark the same session)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-03T13:05:00Z')); // within lateAfterMin: a check-in is «حاضر»
  });
  afterEach(() => vi.useRealTimers());

  /** 1 absent (with a note typed elsewhere), 2 and 3 not marked yet, 4 present */
  const LOADED: AttendanceSheet = {
    ...SHEET,
    rows: [1, 2, 3, 4].map((id) => ({
      ...SHEET.rows[0]!, studentId: id, code: `S${id}`, name: `Student ${id}`,
      status: id === 1 ? 'absent' as const : id === 4 ? 'present' as const : null, note: id === 1 ? 'اعتذر ولي الأمر' : null,
    })),
  };
  const kept = (studentId: number, status: KeptMark['status'], note: string | null = null): KeptMark => ({
    studentId, status, note, checkInAt: status === 'present' || status === 'late' ? '2026-10-03T13:02:00Z' : null,
  });
  const modes = (body: SaveAttendanceRequest) => body.marks.map((m) => [m.studentId, m.status, m.mode]);

  it('a tap replaces (set); a scan, an added guest and a score typed on an unmarked row are check-ins', () => {
    const { state, puts, ok } = harness({ sheet: LOADED });
    state.mark(2, 'excused');
    state.scan('S3');
    state.setScore(1, 'recitation', 5); // absent: no score, nothing changes
    vi.advanceTimersByTime(1000);
    expect(modes(puts[0]!.body)).toEqual([[2, 'excused', 'set'], [3, 'present', 'checkIn']]);
    ok(0);
    state.addGuest({ ...LOADED.rows[0]!, studentId: 9, code: 'G9', guest: true, status: null, note: null }, []);
    vi.advanceTimersByTime(1000);
    expect(modes(puts[1]!.body)).toEqual([[9, 'present', 'checkIn']]);
  });

  it('«الكل حاضر»: unmarked rows as check-ins, absent rows set; «الباقون غائبون»: only where nobody marked them', () => {
    const { state, puts, ok } = harness({ sheet: LOADED });
    state.markRestAbsent();
    vi.advanceTimersByTime(1000);
    expect(modes(puts[0]!.body)).toEqual([[2, 'absent', 'ifUnmarked'], [3, 'absent', 'ifUnmarked']]);
    ok(0);
    const fresh = harness({ sheet: LOADED });
    fresh.state.markAllPresent();
    vi.advanceTimersByTime(1000);
    expect(modes(fresh.puts[0]!.body)).toEqual([[1, 'present', 'set'], [2, 'present', 'checkIn'], [3, 'present', 'checkIn']]);
  });

  it('the latest change of a row decides its mode; a row sent for its scores only never changes the stored status', () => {
    const { state, puts, ok } = harness({ sheet: LOADED });
    state.scan('S2');
    state.mark(2, 'late'); // corrected by hand before the save
    vi.advanceTimersByTime(1000);
    expect(modes(puts[0]!.body)).toEqual([[2, 'late', 'set']]);
    ok(0);
    state.setScore(4, 'homework', 6);
    vi.advanceTimersByTime(1000);
    expect(puts[1]!.body.marks).toEqual([{ studentId: 4, status: 'present', mode: 'ifUnmarked', homework: 6 }]);
  });

  it('the loaded note is never sent (the server keeps the stored one)', () => {
    const { state, puts } = harness({ sheet: LOADED });
    state.mark(1, 'excused');
    vi.advanceTimersByTime(1000);
    expect(puts[0]!.body.marks).toEqual([{ studentId: 1, status: 'excused', mode: 'set' }]);
    expect(puts[0]!.body.marks[0]).not.toHaveProperty('note');
  });

  it('regression: a check-in at the reception since the sheet was opened survives «الباقون غائبون»', () => {
    const { state, puts, okKept, keptCalls } = harness({ sheet: LOADED });
    state.markRestAbsent(); // 2 was checked in at the reception meanwhile; 3 really is absent
    vi.advanceTimersByTime(1000);
    okKept(0, [kept(2, 'present', 'من شاشة الاستقبال')], [{ studentId: 2, recitationScore: 7, recitationMax: 10, homeworkScore: null, homeworkMax: null }]);
    expect(state.status(2)).toBe('present');
    expect(state.status(3)).toBe('absent');
    expect(state.rows().find((r) => r.studentId === 2)).toMatchObject({ status: 'present', note: 'من شاشة الاستقبال', checkInAt: '2026-10-03T13:02:00Z' });
    // the reception's score shows too, and the row is on the server (no resend, results offered)
    expect(state.score(2, 'recitation')).toBe(7);
    expect(state.dirtyCount()).toBe(0);
    expect(state.savedAbsent()).toEqual(new Set([1, 3]));
    expect([...state.savedResults().keys()]).toEqual([2]);
    expect(keptCalls).toHaveLength(1);
    expect(keptCalls[0]!.rows.map((r) => r.studentId)).toEqual([2]);
    vi.advanceTimersByTime(10_000);
    expect(puts).toHaveLength(1);
  });

  it('a check-in never overrides an excuse: kept as excused, the boxes empty', () => {
    const { state, puts, okKept, keptCalls } = harness({ sheet: LOADED });
    state.setScore(3, 'recitation', 8); // checks 3 in…
    vi.advanceTimersByTime(1000);
    expect(modes(puts[0]!.body)).toEqual([[3, 'present', 'checkIn']]);
    // …but the desk recorded an excuse meanwhile
    okKept(0, [kept(3, 'excused', 'مريض')], [], [{ studentId: 3, field: 'recitation', code: 'not_present' }]);
    expect(state.status(3)).toBe('excused');
    expect(state.score(3, 'recitation')).toBeNull();
    expect(state.scoreDirty().size).toBe(0);
    expect(state.scoreRejected().size).toBe(0);
    expect(state.canScore(3)).toBe(false);
    expect(keptCalls).toHaveLength(1);
  });

  it('a kept row changed here while the save was out keeps the new change (sent next, with its own mode)', () => {
    const { state, puts, okKept, keptCalls } = harness({ sheet: LOADED });
    state.markRestAbsent();
    vi.advanceTimersByTime(1000);
    state.mark(2, 'late'); // a tap while the save is in flight
    okKept(0, [kept(2, 'present')]);
    expect(state.status(2)).toBe('late');
    expect(keptCalls).toHaveLength(0);
    vi.advanceTimersByTime(1000);
    expect(modes(puts[1]!.body)).toEqual([[2, 'late', 'set']]);
  });

  it('kept with the status that was sent (nothing new): no notice', () => {
    const { state, okKept, keptCalls } = harness({ sheet: LOADED });
    state.scan('S2');
    vi.advanceTimersByTime(1000);
    okKept(0, [kept(2, 'present')]);
    expect(state.status(2)).toBe('present');
    expect(keptCalls).toHaveLength(0);
  });

  it('an answer without `kept` (an older server) is read as nothing kept', () => {
    const { state, puts, ok } = harness({ sheet: LOADED });
    state.markRestAbsent();
    vi.advanceTimersByTime(1000);
    ok(0);
    expect(state.status(2)).toBe('absent');
    expect(state.savedAbsent()).toEqual(new Set([1, 2, 3]));
    expect(puts).toHaveLength(1);
  });

  it('scan() tries the code as typed first: an imported code with Arabic letters («أ15») is found as it is', () => {
    const sheet: AttendanceSheet = { ...SHEET, rows: [{ ...SHEET.rows[0]!, code: 'أ15' }, { ...SHEET.rows[1]!, code: 'H15' }] };
    const { state } = harness({ sheet });
    expect(state.scan('أ١٥')).toMatchObject({ row: { studentId: 1 } });
    expect(state.scan('\u200fأ15 ')).toMatchObject({ row: { studentId: 1 }, repeated: true });
    expect(state.scan('h15')).toMatchObject({ row: { studentId: 2 } });
    expect(scanCodeForms('أ15')).toEqual(['أ15', 'H15']);
    expect(scanCodeForms('ٍلإ00001')).toEqual(['ٍلإ00001', 'ST00001']);
    expect(scanCodeForms('ST٠٠٠٠١')).toEqual(['ST00001']);
    expect(scanCodeForms('  ')).toEqual([]);
  });

  it('scan() undoes the Arabic layout: «ٍلإ1» finds the code ST1', () => {
    const sheet: AttendanceSheet = { ...SHEET, rows: [{ ...SHEET.rows[0]!, code: 'ST1' }] };
    const { state } = harness({ sheet });
    expect(state.scan('ٍلإ١')).toMatchObject({ row: { studentId: 1 }, status: 'present' });
    expect(state.scan('st1')).toMatchObject({ repeated: true });
  });
});
