import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Subject, of } from 'rxjs';
import type { ExamPublishResponse, ExamResultRejectCode, ExamSheet, ExamSheetRow, SaveExamResultsRequest, SaveExamResultsResponse } from '@ecms/shared';
import { ExamSheetState, UnsavedRowsError, readScore, scoreProblem, type ExamSheetApi } from './exam-sheet.state';
import { examQueue, examWaRows } from './exam-wa';

const row = (id: number, o: Partial<ExamSheetRow> = {}): ExamSheetRow => ({
  studentId: id, code: `S${id}`, name: `Student ${id}`, nameAr: `طالب ${id}`, phone: null, guardianPhone: null, guardianName: null,
  whatsapp: null, member: true, attendance: null, score: null, absent: false, note: null, resultsUrl: `https://c.example/s/tok${id}`,
  lastSent: {}, ...o,
});

const SHEET: ExamSheet = {
  exam: {
    id: 7, groupId: 1, groupName: 'رياضيات أ', subject: 'Math', subjectAr: 'الرياضيات', grade: null, teacher: null, title: 'اختبار الوحدة الأولى',
    examDate: '2026-10-08', maxScore: 20, notes: null, seriesKey: 'k', publishedAt: null, publishedBy: null, sessionId: null,
  },
  siblings: [],
  rows: [row(1), row(2, { score: 15, note: 'جيد' }), row(3, { absent: true })],
};

const httpError = (status: number, code?: string) => ({ status, error: code ? { code, message: { ar: 'x', en: 'x' } } : null });

function harness(opts: { user?: () => unknown; sheet?: ExamSheet; manualSheets?: boolean } = {}) {
  const puts: { examId: number; body: SaveExamResultsRequest; res: Subject<SaveExamResultsResponse> }[] = [];
  const publishes: { on: boolean; res: Subject<ExamPublishResponse> }[] = [];
  let sheet = structuredClone(opts.sheet ?? SHEET);
  const gets: Subject<ExamSheet>[] = [];
  const api: ExamSheetApi = {
    sheet: () => {
      if (!opts.manualSheets || !gets.length) {
        if (opts.manualSheets) gets.push(new Subject());
        return of(structuredClone(sheet));
      }
      const res = new Subject<ExamSheet>();
      gets.push(res);
      return res;
    },
    save: (examId, body) => {
      const res = new Subject<SaveExamResultsResponse>();
      puts.push({ examId, body, res });
      return res;
    },
    publish: () => {
      const res = new Subject<ExamPublishResponse>();
      publishes.push({ on: true, res });
      return res;
    },
    unpublish: () => {
      const res = new Subject<ExamPublishResponse>();
      publishes.push({ on: false, res });
      return res;
    },
  };
  const failed: unknown[] = [];
  const rejectedCalls: { studentId: number; code: ExamResultRejectCode }[][] = [];
  const state = new ExamSheetState({
    api, onSaveFailed: (e) => failed.push(e), currentUser: opts.user, onRejected: (r) => rejectedCalls.push([...r]),
  });
  void state.load(7);
  const ok = (i: number, rejected: { studentId: number; code: ExamResultRejectCode }[] = [], maxScore = 20) => {
    puts[i]!.res.next({ saved: puts[i]!.body.results.length - rejected.length, removed: 0, rejected, maxScore });
    puts[i]!.res.complete();
  };
  const fail = (i: number, e: unknown) => puts[i]!.res.error(e);
  const serverSheet = (s: ExamSheet) => { sheet = s; };
  /** answer the i-th GET (manualSheets: the first one is answered at once) with the sheet as it was when it was sent */
  const answer = (i: number, s: ExamSheet) => {
    gets[i]!.next(structuredClone(s));
    gets[i]!.complete();
  };
  return { state, puts, publishes, failed, ok, fail, rejectedCalls, serverSheet, answer };
}

describe('score text', () => {
  it('reads through parseNumberText: Arabic-Indic digits and «٫», a trailing point; unfinished «-» / «.» are not ok', () => {
    expect(readScore('١٨')).toEqual({ ok: true, value: 18 });
    expect(readScore('١٨٫٥')).toEqual({ ok: true, value: 18.5 });
    expect(readScore('7.')).toEqual({ ok: true, value: 7 });
    expect(readScore('')).toEqual({ ok: true, value: null });
    expect(readScore('-')).toEqual({ ok: false, value: null });
    expect(readScore('.')).toEqual({ ok: false, value: null });
    expect(readScore('-3')).toEqual({ ok: true, value: -3 });
  });

  it('flags a score below 0, over the maximum or with more than 2 decimals', () => {
    expect(scoreProblem('20', 20)).toBeNull();
    expect(scoreProblem('0', 20)).toBeNull();
    expect(scoreProblem('19.75', 20)).toBeNull();
    expect(scoreProblem('20.01', 20)).toBe('range');
    expect(scoreProblem('8.125', 20)).toBe('range');
    expect(scoreProblem('-', 20)).toBe('format');
    expect(scoreProblem('-3', 20)).toBe('range');
    expect(scoreProblem('', 20)).toBeNull();
  });
});

describe('exam sheet autosave', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('loads drafts from the stored results', () => {
    const { state } = harness();
    expect(state.draft(2)).toEqual({ text: '15', absent: false, note: 'جيد' });
    expect(state.draft(3)).toEqual({ text: '', absent: true, note: '' });
    expect(state.summary()).toMatchObject({ total: 3, scored: 1, absent: 1, empty: 1, average: 75 });
    expect(state.state()).toBe('idle');
  });

  it('sends only the changed rows after 1 s, with the typed score parsed (Arabic digits)', () => {
    const { state, puts, ok } = harness();
    state.setScore(1, '١٨٫٥');
    vi.advanceTimersByTime(999);
    expect(puts).toHaveLength(0);
    vi.advanceTimersByTime(1);
    expect(puts).toHaveLength(1);
    expect(puts[0]!.body).toEqual({ results: [{ studentId: 1, score: 18.5, absent: false, note: null }] });
    expect(state.state()).toBe('saving');
    ok(0);
    expect(state.state()).toBe('saved');
    expect(state.stored()[1]).toEqual({ score: 18.5, absent: false, note: null });
    expect(state.savedScores().get(1)).toBe(18.5);
  });

  it('«غائب» clears the score; typing a score clears «غائب»', () => {
    const { state, puts } = harness();
    state.setAbsent(2, true);
    expect(state.draft(2)).toEqual({ text: '', absent: true, note: 'جيد' });
    state.setScore(3, '12');
    expect(state.draft(3)).toMatchObject({ text: '12', absent: false });
    vi.advanceTimersByTime(1000);
    expect(puts[0]!.body.results).toEqual([
      { studentId: 2, score: null, absent: true, note: 'جيد' },
      { studentId: 3, score: 12, absent: false, note: null },
    ]);
  });

  it('an emptied row is sent empty (the API deletes it); typing back the stored value sends nothing', () => {
    const { state, puts } = harness();
    state.setNote(2, '');
    state.setScore(2, '');
    vi.advanceTimersByTime(1000);
    expect(puts[0]!.body.results).toEqual([{ studentId: 2, score: null, absent: false, note: null }]);

    const h = harness();
    h.state.setScore(2, '16');
    h.state.setScore(2, '15');
    vi.advanceTimersByTime(1000);
    expect(h.puts).toHaveLength(0);
    expect(h.state.dirtyCount()).toBe(0);
  });

  it('an invalid box is flagged and not sent; the other rows are', () => {
    const { state, puts } = harness();
    state.setScore(1, '25');
    state.setScore(2, '17');
    expect(state.problems().get(1)).toBe('range');
    vi.advanceTimersByTime(1000);
    expect(puts[0]!.body.results.map((r) => r.studentId)).toEqual([2]);
    state.setScore(1, '-');
    expect(state.problems().get(1)).toBe('format');
    state.setScore(1, '1a٢');
    expect(state.draft(1).text).toBe('12');
  });

  it('shows «invalid» when only invalid rows are left', () => {
    const { state, ok } = harness();
    state.setScore(1, '25');
    state.setScore(2, '17');
    vi.advanceTimersByTime(1000);
    ok(0);
    expect(state.state()).toBe('invalid');
    state.setScore(1, '20');
    expect(state.state()).toBe('dirty');
  });

  it('rows the server rejected keep their draft, are flagged and not re-sent until edited', () => {
    const { state, puts, ok, rejectedCalls } = harness();
    state.setScore(1, '10');
    state.setScore(2, '11');
    vi.advanceTimersByTime(1000);
    ok(0, [{ studentId: 1, code: 'not_on_sheet' }]);
    expect(state.rejected().get(1)).toBe('not_on_sheet');
    expect(state.draft(1).text).toBe('10');
    expect(state.stored()[1]).toEqual({ score: null, absent: false, note: null });
    expect(state.stored()[2]).toEqual({ score: 11, absent: false, note: 'جيد' });
    expect(rejectedCalls).toEqual([[{ studentId: 1, code: 'not_on_sheet' }]]);
    vi.advanceTimersByTime(60_000);
    expect(puts).toHaveLength(1);
    state.setScore(1, '9');
    expect(state.rejected().has(1)).toBe(false);
    vi.advanceTimersByTime(1000);
    expect(puts).toHaveLength(2);
  });

  it('a row edited while its save is in flight stays dirty and is sent again', () => {
    const { state, puts, ok } = harness();
    state.setScore(1, '10');
    vi.advanceTimersByTime(1000);
    state.setScore(1, '11');
    ok(0);
    expect(state.dirty().has(1)).toBe(true);
    vi.advanceTimersByTime(1000);
    expect(puts[1]!.body.results).toEqual([{ studentId: 1, score: 11, absent: false, note: null }]);
  });

  it('retries a transient failure with back-off; stops on a permanent one and reports it once', () => {
    const { state, puts, failed, fail, ok } = harness();
    state.setScore(1, '10');
    vi.advanceTimersByTime(1000);
    fail(0, httpError(503));
    expect(state.state()).toBe('error');
    vi.advanceTimersByTime(5000);
    expect(puts).toHaveLength(2);
    ok(1);
    expect(state.state()).toBe('saved');

    state.setScore(2, '12');
    vi.advanceTimersByTime(1000);
    fail(2, httpError(404, 'exam_not_found'));
    vi.advanceTimersByTime(10 * 60_000);
    expect(puts).toHaveLength(3);
    expect(failed).toHaveLength(1);
    expect(state.state()).toBe('dirty');
  });

  it('typed back while the save is in flight: the stored value is the one sent, so the box is sent again', () => {
    const { state, puts, ok } = harness();
    state.setScore(2, '16');
    vi.advanceTimersByTime(1000);
    state.setScore(2, '15'); // back to what was loaded, while 16 is on its way
    expect(state.dirty().has(2)).toBe(false);
    ok(0);
    expect(state.stored()[2]!.score).toBe(16);
    expect(state.dirty().has(2)).toBe(true);
    vi.advanceTimersByTime(1000);
    expect(puts[1]!.body.results).toEqual([{ studentId: 2, score: 15, absent: false, note: 'جيد' }]);
  });

  it('Arabic digits typed for the stored value are the stored value: nothing to send, nothing to resend', () => {
    const { state, puts, ok } = harness();
    state.setScore(2, '١٥');
    expect(state.dirty().has(2)).toBe(false);
    state.setScore(1, '١٨٫٥');
    vi.advanceTimersByTime(1000);
    ok(0);
    expect(state.dirty().size).toBe(0);
    vi.advanceTimersByTime(10_000);
    expect(puts).toHaveLength(1);
  });

  it('leaving a box shows a valid score the way it is stored, without sending anything new', () => {
    const { state, puts, ok } = harness();
    state.setScore(1, '١٨٫٥');
    expect(state.draft(1).text).toBe('18.5'); // cleaned while typing
    state.setScore(3, '07.');
    vi.advanceTimersByTime(1000);
    ok(0);
    state.normalizeScore(3);
    expect(state.draft(3).text).toBe('7');
    expect(state.dirty().size).toBe(0);
    state.setScore(2, '٢٥');
    state.normalizeScore(2); // out of range: left as typed
    expect(state.draft(2).text).toBe('25');
    vi.advanceTimersByTime(10_000);
    expect(puts).toHaveLength(1);
  });

  it('the maximum the server answers with replaces the loaded one (changed elsewhere meanwhile)', () => {
    const { state, ok } = harness();
    state.setScore(1, '10');
    vi.advanceTimersByTime(1000);
    ok(0, [], 30);
    expect(state.maxScore()).toBe(30);
  });

  it('never sends once another user is signed in; dispose() flushes pending rows once', () => {
    let user: unknown = 1;
    const { state, puts } = harness({ user: () => user });
    state.setScore(1, '10');
    user = 2;
    vi.advanceTimersByTime(1000);
    expect(puts).toHaveLength(0);

    const h = harness();
    h.state.setScore(1, '10');
    h.state.dispose();
    expect(h.puts).toHaveLength(1);
    h.state.setScore(2, '5');
    vi.advanceTimersByTime(10_000);
    expect(h.puts).toHaveLength(1);
  });

  it('a reload answered with data older than a save here never wipes what was just saved', () => {
    const { state, ok, answer } = harness({ manualSheets: true });
    void state.load(7); // GET #1 goes out while nothing is saved yet
    state.setScore(1, '18');
    vi.advanceTimersByTime(1000);
    ok(0);
    expect(state.dirty().has(1)).toBe(false);
    answer(1, SHEET); // stale: row 1 still empty there
    expect(state.draft(1).text).toBe('18');
    expect(state.stored()[1]!.score).toBe(18);
    expect(state.savedScores().get(1)).toBe(18);
    // a later reload takes the server's values again
    void state.load(7);
    answer(2, { ...SHEET, rows: [row(1, { score: 17 }), row(2), row(3)] });
    expect(state.draft(1).text).toBe('17');
  });

  it('reloading keeps the rows being edited and takes the rest from the server', async () => {
    const { state, serverSheet } = harness();
    state.setScore(1, '10');
    serverSheet({ ...structuredClone(SHEET), exam: { ...SHEET.exam, maxScore: 25 }, rows: [row(1, { score: 3 }), row(2, { score: 14 })] });
    await state.load(7);
    expect(state.maxScore()).toBe(25);
    expect(state.draft(1).text).toBe('10');
    expect(state.draft(2).text).toBe('14');
    expect(state.rows().map((r) => r.studentId)).toEqual([1, 2]);
    expect(state.dirty().has(1)).toBe(true);
  });
});

describe('publishing', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('saves pending rows first, then publishes; the header follows', async () => {
    const { state, puts, publishes, ok } = harness();
    state.setScore(1, '18');
    const p = state.setPublished(true);
    expect(puts).toHaveLength(1);
    expect(publishes).toHaveLength(0);
    ok(0);
    await vi.waitFor(() => expect(publishes).toHaveLength(1));
    publishes[0]!.res.next({ publishedAt: '2026-10-08T10:00:00.000Z', publishedBy: 'Owner' });
    publishes[0]!.res.complete();
    await p;
    expect(state.published()).toBe(true);
    expect(state.sheet()!.exam.publishedBy).toBe('Owner');
  });

  it('rows typed while a save is in flight are saved too before publishing (no UnsavedRowsError)', async () => {
    const { state, puts, publishes, ok } = harness();
    state.setScore(1, '18');
    vi.advanceTimersByTime(1000); // the autosave of row 1 goes out
    state.setScore(2, '12'); // typed while it is in flight
    const p = state.setPublished(true);
    ok(0);
    await vi.waitFor(() => expect(puts).toHaveLength(2));
    expect(puts[1]!.body.results).toEqual([{ studentId: 2, score: 12, absent: false, note: 'جيد' }]);
    expect(publishes).toHaveLength(0);
    ok(1);
    await vi.waitFor(() => expect(publishes).toHaveLength(1));
    publishes[0]!.res.next({ publishedAt: '2026-10-08T10:00:00.000Z', publishedBy: 'Owner' });
    publishes[0]!.res.complete();
    await p;
    expect(state.published()).toBe(true);
    expect(state.pending()).toEqual([]);
  });

  it('nothing is published when the pending rows could not be saved', async () => {
    const { state, publishes, fail } = harness();
    state.setScore(1, '18');
    const p = state.setPublished(true);
    fail(0, httpError(422, 'validation'));
    await expect(p).rejects.toBeInstanceOf(UnsavedRowsError);
    expect(publishes).toHaveLength(0);
  });
});

describe('WhatsApp results', () => {
  const published = (rows: ExamSheetRow[]): ExamSheet => ({ ...SHEET, exam: { ...SHEET.exam, publishedAt: '2026-10-08T10:00:00Z' }, rows });
  const center = { templates: {}, name: 'مركز النور' };
  const all = () => true;

  it('nothing before publishing, nothing for a row without a saved score', () => {
    expect(examWaRows(SHEET, new Map([[1, 18]]), center, all).size).toBe(0);
    const s = published([row(1, { guardianPhone: '01012345678' }), row(2, { guardianPhone: '01112345678' })]);
    expect([...examWaRows(s, new Map([[1, 18]]), center, all).keys()]).toEqual([1]);
  });

  it('one message per recipient: Arabic text with «18 من 20», the rating and the /s/ link; the student\'s own number only', () => {
    const s = published([row(1, { guardianPhone: '01012345678', phone: '01112345678', guardianName: 'أحمد' })]);
    const r = examWaRows(s, new Map([[1, 18]]), center, all).get(1)!;
    expect(r.guardian).toMatchObject({ kind: 'exam', phone: '+201012345678', ref: { examId: 7 }, key: 'e-7-1' });
    expect(r.student).toMatchObject({ kind: 'exam_student', phone: '+201112345678', key: 'es-7-1' });
    const text = decodeURIComponent(r.guardian!.link!.split('?text=')[1]!);
    expect(text).toContain('18 من 20');
    expect(text).toContain('ممتاز');
    expect(text).toContain('الرياضيات');
    expect(text).toContain('https://c.example/s/tok1');
    expect(text).toContain('مركز النور');
    expect(r.guardian!.link).toMatch(/^https:\/\/wa\.me\/201012345678\?text=/);
  });

  it('the student message is dropped when it is the guardian\'s number; only the kinds the user may send', () => {
    const s = published([row(1, { guardianPhone: '01012345678', phone: '01012345678' })]);
    expect(examWaRows(s, new Map([[1, 9]]), center, all).get(1)!.student).toBeNull();
    const onlyGuardian = examWaRows(published([row(1, { guardianPhone: '01012345678', phone: '01112345678' })]), new Map([[1, 9]]), center, (k) => k === 'exam');
    expect(onlyGuardian.get(1)).toMatchObject({ student: null, guardian: { kind: 'exam' } });
    expect(examWaRows(s, new Map([[1, 9]]), center, () => false).size).toBe(0);
  });

  it('the queue walks unsent sendable messages in sheet order, guardian first', () => {
    const s = published([
      row(1, { guardianPhone: '01012345678', phone: '01112345678', lastSent: { exam: '2026-10-08T11:00:00Z' } }),
      row(2, { guardianPhone: null, phone: null }),
      row(3, { guardianPhone: '01212345678' }),
    ]);
    const rows = examWaRows(s, new Map([[1, 18], [2, 10], [3, 12]]), center, all);
    const q = examQueue(s, rows, new Map());
    expect(q).toMatchObject({ remaining: 2, sent: 1, blocked: 1 });
    expect(q.next).toMatchObject({ studentId: 1, kind: 'exam_student' });
    const after = examQueue(s, rows, new Map([['es-7-1', 'now']]));
    expect(after.next).toMatchObject({ studentId: 3, kind: 'exam' });
  });
});
