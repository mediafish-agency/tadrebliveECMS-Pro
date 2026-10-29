import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Subject, of, throwError, type Observable } from 'rxjs';
import type {
  CheckInRequest, CheckInResponse, CollectPaymentRequest, CollectPaymentResponse, GuestCheckResponse, PosExam, PosLookupResponse,
  PosSession, PosStudentCard, SaveExamResultsRequest, SaveExamResultsResponse, StudentSessionMarksRequest, StudentSessionMarksResponse,
} from '@ecms/shared';
import { PosState, canCheckIn, switchTarget, type PosStateApi, type PosStateDeps } from './pos.state';
import { isUnconfirmedFailure, memoryUnconfirmedStore } from './unconfirmed-payment';

const SESSION: PosSession = {
  sessionId: 11, groupId: 3, groupName: 'رياضيات (أ)', subject: 'الرياضيات', teacher: 'أ. سامح', room: null, date: '2026-10-08',
  startTime: '16:00', endTime: '18:00', startsAt: '2026-10-08T13:00:00Z', state: 'scheduled', phase: 'live', lessonNo: null, member: true,
  status: null, checkInAt: null, recitationScore: null, recitationMax: null, homeworkScore: null, homeworkMax: null, coveredBy: null,
};
const EXAM: PosExam = {
  examId: 21, groupId: 3, groupName: 'رياضيات (أ)', subject: 'الرياضيات', title: 'اختبار الشهر', examDate: '2026-10-08', maxScore: 20,
  publishedAt: null, member: true, score: null, absent: false, note: 'راجع الباب الثاني',
};

function card(id = 7, dueNow = 300): PosStudentCard {
  return {
    student: { id, code: `ST0000${id}`, name: `طالب ${id}`, nameAr: `طالب ${id}`, grade: null, phone: null, guardianPhone: null, guardianName: null, status: 'active', active: true },
    today: '2026-10-08', now: '2026-10-08T13:05:00Z', groups: [], sessions: [{ ...SESSION }],
    marks: { recitation: { enabled: true, max: 10 }, homework: { enabled: true, max: 10 } }, lateAfterMin: 10, exams: [{ ...EXAM }],
    money: {
      balance: { dueNow, overdue: 0, totalOpen: dueNow, nextDue: null, credit: 0 },
      installments: dueNow ? [{ id: 1, dueDate: '2026-10-01', residual: dueNow, amount: dueNow, paid: 0, kind: 'monthly', state: 'open', payStatus: 'due' } as never] : [],
      lastPayment: null,
    },
  };
}

const lookupWith = (c: PosStudentCard | null, candidates = c ? [c.student] : []): PosLookupResponse => ({
  query: 'x', matchedBy: c ? 'code' : null, candidates, more: false, card: c,
});
const httpError = (status: number, code?: string) => ({ status, error: code ? { code, message: { ar: 'x', en: 'x' } } : null });
const checkInRes = (over: Partial<CheckInResponse> = {}): CheckInResponse => ({
  result: 'checked_in', sessionId: 11, studentId: 7, status: 'present', previous: null, checkInAt: '2026-10-08T13:05:00Z', guest: false, charged: 0,
  marks: { studentId: 7, recitationScore: null, recitationMax: null, homeworkScore: null, homeworkMax: null }, ...over,
});

/** The API fake: the payment, the check-in and the lookup are answered by hand; the card reload at once. */
function harness(over: Partial<PosStateDeps> = {}, settings = { autoPrint: true, autoClearSec: 8, idleSec: 60 }) {
  const calls = {
    lookups: [] as { q: string; res: Subject<PosLookupResponse> }[],
    collects: [] as { req: CollectPaymentRequest; key: string; res: Subject<CollectPaymentResponse> }[],
    checkIns: [] as { sessionId: number; body: CheckInRequest; res: Subject<CheckInResponse> }[],
    guestChecks: [] as number[],
    marks: [] as { sessionId: number; studentId: number; body: StudentSessionMarksRequest }[],
    exams: [] as { examId: number; body: SaveExamResultsRequest }[],
    students: [] as number[],
  };
  let current = card();
  let guestCheck: GuestCheckResponse = { memberState: 'not_member' } as GuestCheckResponse;
  let marksRes: StudentSessionMarksResponse = { marks: { studentId: 7, recitationScore: 8, recitationMax: 10, homeworkScore: null, homeworkMax: null }, marksRejected: [] };
  let examRes: SaveExamResultsResponse = { saved: 1, removed: 0, rejected: [], maxScore: 20 };
  const api: PosStateApi = {
    lookup: (q) => {
      const res = new Subject<PosLookupResponse>();
      calls.lookups.push({ q, res });
      return res;
    },
    student: (id) => {
      calls.students.push(id);
      return of(structuredClone({ ...current, student: { ...current.student, id } }));
    },
    collect: (req, key) => {
      const res = new Subject<CollectPaymentResponse>();
      calls.collects.push({ req, key, res });
      return res;
    },
    checkIn: (sessionId, body) => {
      const res = new Subject<CheckInResponse>();
      calls.checkIns.push({ sessionId, body, res });
      return res;
    },
    guestCheck: (sessionId) => {
      calls.guestChecks.push(sessionId);
      return of(guestCheck);
    },
    studentMarks: (sessionId, studentId, body) => {
      calls.marks.push({ sessionId, studentId, body });
      return of(marksRes);
    },
    examResults: (examId, body) => {
      calls.exams.push({ examId, body });
      return of(examRes);
    },
  };
  let keyNo = 0;
  const prints: number[] = [];
  const beeps: string[] = [];
  const cleared: string[] = [];
  const guestAnswers: boolean[] = [];
  const state = new PosState({
    api, newKey: () => `key-${++keyNo}`, printReceipt: (id) => prints.push(id), settings: () => settings,
    confirmGuest: async () => guestAnswers.shift() ?? false, beep: (k) => beeps.push(k), onCleared: (w) => cleared.push(w),
    today: () => '2026-10-08', ...over,
  });
  const scanCard = (c: PosStudentCard = current) => {
    state.lookup(c.student.code);
    calls.lookups.at(-1)!.res.next(lookupWith(c));
  };
  const paid = (i: number, paymentId = 501) => {
    calls.collects[i]!.res.next({ paymentId, receiptNo: `RC-${paymentId}`, allocations: [], unallocated: 0, balance: current.money!.balance });
    calls.collects[i]!.res.complete();
  };
  const answer = (i: number, r: CheckInResponse | { error: unknown }) => {
    const call = calls.checkIns[i]!;
    if ('error' in r) call.res.error(r.error);
    else {
      call.res.next(r);
      call.res.complete();
    }
  };
  return {
    state, calls, prints, beeps, cleared, guestAnswers, scanCard, paid, answer, settings,
    setCard: (c: PosStudentCard) => (current = c),
    setGuestCheck: (g: GuestCheckResponse) => (guestCheck = g),
    setMarksRes: (r: StudentSessionMarksResponse) => (marksRes = r),
    setExamRes: (r: SaveExamResultsResponse) => (examRes = r),
  };
}

const flush = () => new Promise<void>((r) => queueMicrotask(r));
/** a few microtask turns: an awaited dep's continuation has run (the lookup tests use fake timers) */
const tick = async () => {
  for (let i = 0; i < 5; i++) await flush();
};

describe('reception screen: lookup', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('a scan that finds one student opens the card at once, with the amount due now prefilled', () => {
    const { state, scanCard, beeps, calls } = harness();
    scanCard();
    expect(calls.lookups[0]!.q).toBe('ST00007');
    expect(state.card()?.student.id).toBe(7);
    expect(state.amountText()).toBe('300');
    expect(state.amount()).toBe(300);
    expect(state.preview().dueAfter).toBe(0);
    expect(beeps).toEqual(['success']);
  });

  it('several students → the list; picking one fetches its card; nobody → a message', () => {
    const { state, calls } = harness();
    state.lookup('010');
    calls.lookups[0]!.res.next(lookupWith(null, [card(7).student, card(8).student]));
    expect(state.candidates()?.map((c) => c.id)).toEqual([7, 8]);
    expect(state.card()).toBeNull();
    state.open(8);
    expect(state.card()?.student.id).toBe(8);
    expect(state.candidates()).toBeNull();

    state.lookup('zzz');
    calls.lookups[1]!.res.next(lookupWith(null));
    expect(state.card()).toBeNull();
    expect(state.message()).toMatchObject({ kind: 'bad', key: 'notFound', params: { q: 'zzz' } });
  });

  it('a code nobody has is offered to the page as a book\'s label first: taken → no message, the card stays; not → «غير موجود»', async () => {
    const tried: string[] = [];
    let isItem = true;
    const { state, calls, scanCard, beeps } = harness({ unknownCode: async (q) => (tried.push(q), isItem) });
    scanCard();
    expect(state.card()?.student.id).toBe(7);
    state.lookup('LBL-0042');
    calls.lookups[1]!.res.next(lookupWith(null));
    await tick();
    expect(tried).toEqual(['LBL-0042']);
    expect(state.card()?.student.id).toBe(7);
    expect(state.message()).toBeNull();
    expect(beeps).not.toContain('error');

    isItem = false;
    state.lookup('zzz');
    calls.lookups[2]!.res.next(lookupWith(null));
    await tick();
    expect(tried).toEqual(['LBL-0042', 'zzz']);
    expect(state.card()).toBeNull();
    expect(state.message()).toMatchObject({ kind: 'bad', key: 'notFound', params: { q: 'zzz' } });
    expect(beeps).toContain('error');
  });

  it('a newer lookup wins over a label check still running', async () => {
    let release!: (v: boolean) => void;
    const { state, calls, scanCard } = harness({ unknownCode: () => new Promise<boolean>((r) => (release = r)) });
    state.lookup('zzz');
    calls.lookups[0]!.res.next(lookupWith(null));
    scanCard();
    release(false);
    await tick();
    expect(state.card()?.student.id).toBe(7);
    expect(state.message()).toBeNull();
  });

  it('only the latest lookup counts (a slow answer never replaces a newer card)', () => {
    const { state, calls } = harness();
    state.lookup('ST00007');
    state.lookup('ST00008');
    calls.lookups[1]!.res.next(lookupWith(card(8)));
    calls.lookups[0]!.res.next(lookupWith(card(7)));
    expect(state.card()?.student.id).toBe(8);
  });
});

describe('reception screen: «تحصيل وطباعة»', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('one payment and exactly one print per collection, also with a double tap', () => {
    const { state, scanCard, calls, paid, prints } = harness();
    scanCard();
    expect(state.collect()).toBe(true);
    expect(state.collect()).toBe(false); // the double tap
    expect(calls.collects).toHaveLength(1);
    expect(calls.collects[0]!.req).toEqual({ studentId: 7, amount: 300, method: 'cash', reference: null });
    paid(0);
    expect(prints).toEqual([501]);
    expect(state.collected()).toMatchObject({ paymentId: 501, receiptNo: 'RC-501', amount: 300 });
    expect(state.message()).toMatchObject({ kind: 'ok', key: 'collected', params: { receiptNo: 'RC-501' } });
    // the result is on screen: another tap sends nothing and prints nothing
    expect(state.collect()).toBe(false);
    expect(calls.collects).toHaveLength(1);
    expect(prints).toEqual([501]);
    // the card is fetched again (the balance changed)
    expect(calls.students).toEqual([7]);
    state.reprint();
    expect(prints).toEqual([501, 501]);
  });

  it('the idempotency key survives a failure (the retry can never charge twice) and is renewed for the next collection', () => {
    const { state, scanCard, calls, paid, prints } = harness();
    scanCard();
    const first = state.idempotencyKey;
    state.collect();
    calls.collects[0]!.res.error(httpError(0));
    expect(state.message()).toMatchObject({ kind: 'bad' });
    expect(prints).toEqual([]);
    state.collect();
    expect(calls.collects[1]!.key).toBe(first);
    paid(1);
    expect(prints).toEqual([501]);
    // editing the amount after a payment starts a new collection with a new key — from nothing, never «3005»
    state.press('5');
    expect(state.collected()).toBeNull();
    expect(state.amountText()).toBe('5');
    expect(state.idempotencyKey).not.toBe(first);
    state.collect();
    expect(calls.collects[2]!.key).toBe(state.idempotencyKey);
    expect(calls.collects[2]!.key).not.toBe(first);
    expect(calls.collects[2]!.req.amount).toBe(5);
  });

  it('after a payment the first key starts from nothing: a digit, «.» → «0.», ⌫ / C → empty (keypad and keyboard alike)', () => {
    const { state, scanCard, paid, calls } = harness();
    const pay = (i: number) => {
      state.setAmount(300);
      state.collect();
      paid(i, 600 + i);
      expect(state.collected()).not.toBeNull();
      expect(state.amountText()).toBe('300');
    };
    scanCard();
    pay(0);
    state.press('٧'); // an Arabic-Indic digit from the keyboard
    expect(state.amountText()).toBe('7');
    pay(1);
    state.press('.');
    expect(state.amountText()).toBe('0.');
    pay(2);
    state.press('Backspace');
    expect(state.amountText()).toBe('');
    expect(state.canCollect()).toBe(false);
    pay(3);
    state.press('clear');
    expect(state.amountText()).toBe('');
    // a method change after a payment does not offer the amount just collected again
    pay(4);
    state.setMethod('vodafone_cash');
    expect(state.collected()).toBeNull();
    expect(state.amountText()).toBe('');
    expect(state.canCollect()).toBe(false);
    expect(calls.collects.map((c) => c.req.amount)).toEqual([300, 300, 300, 300, 300]);
  });

  it('409 idempotency_mismatch: shown with the receipt number; «تسجيل كدفعة جديدة» takes a new key', () => {
    const { state, scanCard, calls } = harness();
    scanCard();
    const first = state.idempotencyKey;
    state.collect();
    calls.collects[0]!.res.error({ status: 409, error: { code: 'idempotency_mismatch', details: { receiptNo: 'RC-9', fields: ['amount'] } } });
    expect(state.mismatch()).toEqual({ receiptNo: 'RC-9', fields: ['amount'] });
    state.recordAsNew();
    expect(state.mismatch()).toBeNull();
    expect(state.idempotencyKey).not.toBe(first);
  });

  it('auto print off: nothing prints until «إعادة طباعة الإيصال»', () => {
    const h = harness({}, { autoPrint: false, autoClearSec: 8, idleSec: 60 });
    h.scanCard();
    h.state.collect();
    h.paid(0);
    expect(h.prints).toEqual([]);
    h.state.reprint();
    expect(h.prints).toEqual([501]);
  });

  it('the keypad: digits (Arabic-Indic too), one point, two decimals, ⌫ and C; a non-cash method sends its reference', () => {
    const { state, scanCard, calls } = harness();
    scanCard(card(7, 0));
    expect(state.amountText()).toBe('');
    for (const k of ['١', '2', '5', '.', '5', '0', '9', '.']) state.press(k);
    expect(state.amountText()).toBe('125.50');
    state.press('Backspace');
    expect(state.amount()).toBe(125.5);
    state.press('clear');
    expect(state.amountText()).toBe('');
    state.setAmount(200);
    state.setMethod('vodafone_cash');
    state.setReference(' 0100 ');
    state.collect();
    expect(calls.collects[0]!.req).toEqual({ studentId: 7, amount: 200, method: 'vodafone_cash', reference: '0100' });
  });

  it('a scan while the payment is being sent waits for it, then opens the next student', async () => {
    const { state, scanCard, calls, paid } = harness();
    scanCard();
    state.collect();
    state.lookup('ST00008');
    expect(calls.lookups).toHaveLength(1);
    paid(0);
    await flush();
    expect(calls.lookups).toHaveLength(2);
    expect(calls.lookups[1]!.q).toBe('ST00008');
  });

  it('auto clear: the screen empties 8 s after a payment; a touch in between keeps it', () => {
    const { state, scanCard, paid, cleared } = harness();
    scanCard();
    state.collect();
    paid(0);
    vi.advanceTimersByTime(7_999);
    expect(state.card()).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(state.card()).toBeNull();
    expect(state.collected()).toBeNull();
    expect(cleared).toEqual(['auto']);

    scanCard();
    state.press('back');
    state.press('1');
    state.collect();
    paid(1, 502);
    vi.advanceTimersByTime(3_000);
    state.activity(); // the cashier keeps working on this student
    vi.advanceTimersByTime(10_000);
    expect(state.card()).not.toBeNull();
  });

  it('idle: nothing of the student stays after 60 s without a touch; activity restarts the count', () => {
    const { state, scanCard, cleared } = harness();
    scanCard();
    vi.advanceTimersByTime(50_000);
    state.activity();
    vi.advanceTimersByTime(50_000);
    expect(state.card()).not.toBeNull();
    vi.advanceTimersByTime(10_000);
    expect(state.card()).toBeNull();
    expect(state.amountText()).toBe('');
    expect(cleared).toEqual(['idle']);
  });

  it('«مسح» while a payment is being sent is refused; idle waits for it', () => {
    const { state, scanCard, paid, prints } = harness();
    scanCard();
    state.collect();
    state.clear();
    expect(state.card()).not.toBeNull();
    vi.advanceTimersByTime(60_000);
    expect(state.card()).not.toBeNull();
    paid(0);
    expect(prints).toEqual([501]);
    state.clear();
    expect(state.card()).toBeNull();
  });
});

describe('reception screen: a payment sent without an answer (UnconfirmedPayment)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('no answer, idle clear, the same card again: the retry goes out with the SAME key; a notice says so meanwhile', () => {
    const store = memoryUnconfirmedStore();
    const { state, scanCard, calls, paid } = harness({ unconfirmedStore: store });
    scanCard();
    state.collect();
    const first = calls.collects[0]!.key;
    calls.collects[0]!.res.error(httpError(0)); // a timeout: the server may well have recorded it
    expect(state.unconfirmed()).toMatchObject({ key: first, studentId: 7, amount: 300, method: 'cash', studentName: 'طالب 7' });
    expect(store.read()?.key).toBe(first);
    expect(state.unconfirmedHere()).toBe(true);
    vi.advanceTimersByTime(61_000); // nobody touches the screen: idle clear
    expect(state.card()).toBeNull();
    expect(state.unconfirmed()?.key).toBe(first); // never silently dropped
    scanCard(card(8)); // another student: a new key
    expect(state.unconfirmedHere()).toBe(false);
    expect(state.idempotencyKey).not.toBe(first);
    scanCard(); // the same card again
    expect(state.unconfirmedHere()).toBe(true);
    state.collect();
    expect(calls.collects[1]!.key).toBe(first);
    paid(1);
    // the server answered (the payment it had, or a new one): known now
    expect(state.unconfirmed()).toBeNull();
    expect(store.read()).toBeNull();
  });

  it('kept across pages (the terminal session store): a new screen reuses the key for that student', () => {
    const store = memoryUnconfirmedStore({ key: 'old-key', studentId: 7, studentName: 'طالب 7', amount: 300, method: 'cash', at: '2026-10-08T10:00:00Z' });
    const { state, scanCard, calls } = harness({ unconfirmedStore: store });
    expect(state.unconfirmed()?.key).toBe('old-key');
    scanCard();
    state.collect();
    expect(calls.collects[0]!.key).toBe('old-key');
  });

  it('a mismatch proves the earlier attempt was recorded: the record goes, the mismatch shows its receipt', () => {
    const store = memoryUnconfirmedStore({ key: 'old-key', studentId: 7, studentName: 'طالب 7', amount: 300, method: 'cash', at: '2026-10-08T10:00:00Z' });
    const { state, scanCard, calls } = harness({ unconfirmedStore: store });
    scanCard();
    state.setAmount(250);
    state.collect();
    calls.collects[0]!.res.error({ status: 409, error: { code: 'idempotency_mismatch', details: { receiptNo: 'RC-1', fields: ['amount'] } } });
    expect(state.unconfirmed()).toBeNull();
    expect(state.mismatch()?.receiptNo).toBe('RC-1');
    state.recordAsNew();
    expect(state.idempotencyKey).not.toBe('old-key');
  });

  it('a refusal (4xx) is not unconfirmed; «تمت مراجعة الحساب» drops the record and renews the key', () => {
    const { state, scanCard, calls } = harness();
    scanCard();
    state.collect();
    calls.collects[0]!.res.error(httpError(422, 'validation_failed'));
    expect(state.unconfirmed()).toBeNull();
    state.collect();
    calls.collects[1]!.res.error(httpError(503));
    const key = calls.collects[1]!.key;
    expect(state.unconfirmed()?.key).toBe(key);
    state.dismissUnconfirmed();
    expect(state.unconfirmed()).toBeNull();
    expect(state.idempotencyKey).not.toBe(key);
  });

  it('a lookup answered while a payment is being sent never switches the card under it', async () => {
    const { state, scanCard, calls, paid } = harness();
    scanCard();
    state.lookup('ST00008'); // in flight…
    state.collect(); // …the cashier collects on the card still shown
    calls.lookups[1]!.res.next(lookupWith(card(8)));
    expect(state.card()?.student.id).toBe(7);
    paid(0);
    await flush();
    // then the scan runs again and opens the other student
    calls.lookups.at(-1)!.res.next(lookupWith(card(8)));
    expect(state.card()?.student.id).toBe(8);
  });
});

describe('reception screen: check-in', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('checked in (the server decides present or late), already, switched — each says so and reloads the card', async () => {
    const { state, scanCard, calls, answer, beeps } = harness();
    scanCard();
    const p1 = state.checkIn(11);
    expect(state.checkingIn()).toBe(11);
    expect(calls.checkIns[0]).toMatchObject({ sessionId: 11, body: { studentId: 7 } });
    answer(0, checkInRes({ status: 'late' }));
    await p1;
    expect(state.message()).toMatchObject({ kind: 'warn', key: 'checkedIn', params: { group: 'رياضيات (أ)', status: 'late' } });
    expect(state.checkingIn()).toBeNull();
    expect(calls.students).toEqual([7]);

    const p2 = state.checkIn(11);
    answer(1, checkInRes({ result: 'already', status: 'present', previous: 'present' }));
    await p2;
    expect(state.message()).toMatchObject({ kind: 'warn', key: 'already' });

    const p3 = state.checkIn(11, { switchTo: 'late' });
    expect(calls.checkIns[2]!.body).toEqual({ studentId: 7, switchTo: 'late' });
    answer(2, checkInRes({ result: 'switched', status: 'late', previous: 'present' }));
    await p3;
    expect(state.message()).toMatchObject({ kind: 'ok', key: 'switched', params: { status: 'late' } });
    expect(beeps.slice(1)).toEqual(['warn', 'warn', 'success']);
  });

  it('a refused check-in (cancelled, not today) is shown as the server says; nothing is retried', async () => {
    const { state, scanCard, calls, answer } = harness();
    scanCard();
    const p = state.checkIn(11);
    answer(0, { error: httpError(409, 'session_not_today') });
    expect(await p).toBeNull();
    expect(state.message()).toMatchObject({ kind: 'bad', error: httpError(409, 'session_not_today') });
    expect(calls.checkIns).toHaveLength(1);
    expect(calls.guestChecks).toEqual([]);
  });

  it('guest_unconfirmed → the guest check and its dialog → confirmed: sent again with guestConfirmed', async () => {
    const { state, scanCard, calls, answer, guestAnswers } = harness();
    scanCard();
    guestAnswers.push(true);
    const p = state.checkIn(11);
    answer(0, { error: httpError(409, 'guest_unconfirmed') });
    await vi.waitFor(() => expect(calls.checkIns).toHaveLength(2));
    expect(calls.guestChecks).toEqual([11]);
    expect(calls.checkIns[1]!.body).toEqual({ studentId: 7, guestConfirmed: true });
    answer(1, checkInRes({ guest: true }));
    await p;
    expect(state.message()).toMatchObject({ kind: 'ok', key: 'checkedInGuest' });
  });

  it('the guest dialog cancelled: nothing more is sent', async () => {
    const { state, scanCard, calls, answer, guestAnswers } = harness();
    scanCard();
    guestAnswers.push(false);
    const p = state.checkIn(11);
    answer(0, { error: httpError(409, 'guest_unconfirmed') });
    expect(await p).toBeNull();
    expect(calls.checkIns).toHaveLength(1);
    expect(state.checkingIn()).toBeNull();
  });

  it('another group\'s session: the guest check first; a member is checked in without the dialog', async () => {
    const { state, scanCard, calls, answer, guestAnswers, setGuestCheck } = harness();
    scanCard();
    guestAnswers.push(true);
    const p = state.checkIn(30, { guest: true, groupName: 'فيزياء' });
    await vi.waitFor(() => expect(calls.checkIns).toHaveLength(1));
    expect(calls.guestChecks).toEqual([30]);
    expect(calls.checkIns[0]).toMatchObject({ sessionId: 30, body: { studentId: 7, guestConfirmed: true } });
    answer(0, checkInRes({ sessionId: 30, guest: true }));
    await p;
    expect(state.message()).toMatchObject({ params: { group: 'فيزياء' } });

    setGuestCheck({ memberState: 'member' } as GuestCheckResponse);
    const p2 = state.checkIn(31, { guest: true });
    await vi.waitFor(() => expect(calls.checkIns).toHaveLength(2));
    expect(calls.checkIns[1]!.body).toEqual({ studentId: 7 });
    answer(1, checkInRes({ sessionId: 31 }));
    await p2;
    expect(guestAnswers).toEqual([]);
  });

  it('which failures may have been recorded', () => {
    for (const s of [0, 408, 500, 502, 503, 504]) expect(isUnconfirmedFailure(httpError(s))).toBe(true);
    for (const s of [400, 401, 403, 404, 409, 422, 429]) expect(isUnconfirmedFailure(httpError(s))).toBe(false);
    expect(isUnconfirmedFailure(new Error('network'))).toBe(true);
  });

  it('tiles: check in when not marked yet or absent; present ↔ late', () => {
    expect(canCheckIn({ phase: 'live', status: null })).toBe(true);
    expect(canCheckIn({ phase: 'upcoming', status: 'absent' })).toBe(true);
    expect(canCheckIn({ phase: 'live', status: 'present' })).toBe(false);
    expect(canCheckIn({ phase: 'cancelled', status: null })).toBe(false);
    expect(switchTarget('present')).toBe('late');
    expect(switchTarget('late')).toBe('present');
    expect(switchTarget('excused')).toBeNull();
  });
});

describe('reception screen: marks and exams', () => {
  it('session marks: only the boxes sent; a refusal is kept per box and said', async () => {
    const { state, scanCard, calls, setMarksRes } = harness();
    scanCard();
    expect(await state.saveMarks(SESSION, { recitation: 8 })).toBe(true);
    expect(calls.marks).toEqual([{ sessionId: 11, studentId: 7, body: { recitation: 8 } }]);
    expect(state.message()).toMatchObject({ kind: 'ok', key: 'marksSaved' });
    setMarksRes({ marks: { studentId: 7, recitationScore: null, recitationMax: null, homeworkScore: null, homeworkMax: null }, marksRejected: [{ studentId: 7, field: 'homework', code: 'not_present' }] });
    expect(await state.saveMarks(SESSION, { homework: 9 })).toBe(false);
    expect(state.marksRejected().get('11:homework')).toBe('not_present');
    expect(state.message()).toMatchObject({ kind: 'warn', key: 'marksRejected.not_present' });
    expect(await state.saveMarks(SESSION, {})).toBe(false); // nothing changed: nothing sent
    expect(calls.marks).toHaveLength(2);
  });

  it('an exam score is one row; the note goes only when the user changed it', async () => {
    const { state, scanCard, calls, setExamRes } = harness();
    scanCard();
    await state.saveExam(EXAM, { score: 18, absent: false });
    expect(calls.exams[0]).toEqual({ examId: 21, body: { results: [{ studentId: 7, score: 18, absent: false }] } });
    await state.saveExam(EXAM, { score: 18, absent: false, note: 'راجع الباب الثاني' }); // unchanged → not sent
    expect(calls.exams[1]!.body.results[0]).not.toHaveProperty('note');
    await state.saveExam(EXAM, { score: null, absent: true, note: 'مريض' });
    expect(calls.exams[2]!.body.results).toEqual([{ studentId: 7, score: null, absent: true, note: 'مريض' }]);
    setExamRes({ saved: 0, removed: 0, rejected: [{ studentId: 7, code: 'out_of_range' }], maxScore: 20 });
    expect(await state.saveExam(EXAM, { score: 25, absent: false })).toBe(false);
    expect(state.examRejected().get(21)).toBe('out_of_range');
    expect(state.message()).toMatchObject({ kind: 'warn', key: 'examRejected.out_of_range', params: { max: 20 } });
  });

  it('errors are shown, never thrown', async () => {
    const api = {
      lookup: () => of(lookupWith(card())), student: () => of(card()),
      studentMarks: (): Observable<StudentSessionMarksResponse> => throwError(() => httpError(500)),
      examResults: (): Observable<SaveExamResultsResponse> => throwError(() => httpError(403)),
    } as unknown as PosStateApi;
    const state = new PosState({ api, newKey: () => 'k', printReceipt: () => undefined, confirmGuest: async () => false });
    state.lookup('ST00007');
    expect(await state.saveMarks(SESSION, { recitation: 1 })).toBe(false);
    expect(state.message()).toMatchObject({ kind: 'bad', error: httpError(500) });
    expect(await state.saveExam(EXAM, { score: 1, absent: false })).toBe(false);
    expect(state.message()).toMatchObject({ kind: 'bad', error: httpError(403) });
    state.dispose();
  });
});
