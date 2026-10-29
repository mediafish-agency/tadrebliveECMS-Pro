import { computed, signal } from '@angular/core';
import { firstValueFrom, tap, type Observable } from 'rxjs';
import {
  POS_LIMITS, cairoToday, parseMoney, round2, toLatinDigits,
  type AttendanceStatus, type CheckInRequest, type CheckInResponse, type CollectPaymentRequest, type CollectPaymentResponse,
  type ExamResultInput, type ExamResultRejectCode, type GuestCheckResponse, type MarkField, type MarkRejectCode, type PosCandidate,
  type PosExam, type PosLookupResponse, type PosSession, type PosStudentCard, type SaveExamResultsRequest, type SaveExamResultsResponse,
  type StudentSessionMarksRequest, type StudentSessionMarksResponse,
} from '@ecms/shared';
import { apiErrorCode } from '../attendance/attendance-sheet.state';
import { CollectSubmission } from '../payments/collect-submission';
import { previewFifo } from '../payments/fifo';
import { paymentMismatch, type PaymentMismatch } from '../payments/payment-mismatch';
import type { BeepKind } from './beep';
import { TERMINAL_DEFAULTS, type TerminalSettings } from './terminal-settings';
import { isUnconfirmedFailure, memoryUnconfirmedStore, type UnconfirmedPayment, type UnconfirmedStore } from './unconfirmed-payment';

/** The endpoints the reception screen uses (PosApi / BillingApi / AttendanceApi / ExamsApi in the app, a fake in tests). */
export interface PosStateApi {
  lookup(q: string): Observable<PosLookupResponse>;
  student(studentId: number): Observable<PosStudentCard>;
  collect(req: CollectPaymentRequest, idempotencyKey: string): Observable<CollectPaymentResponse>;
  checkIn(sessionId: number, body: CheckInRequest): Observable<CheckInResponse>;
  guestCheck(sessionId: number, q: { studentId: number }): Observable<GuestCheckResponse>;
  studentMarks(sessionId: number, studentId: number, body: StudentSessionMarksRequest): Observable<StudentSessionMarksResponse>;
  examResults(examId: number, body: SaveExamResultsRequest): Observable<SaveExamResultsResponse>;
}

export interface PosStateDeps {
  api: PosStateApi;
  /** a fresh idempotency key (newIdempotencyKey) */
  newKey: () => string;
  /** print a payment's receipt (the page's serialized printer) */
  printReceipt: (paymentId: number) => void;
  /**
   * A student from another group on this session («طالب من مجموعة أخرى»): the guest dialog with the check's warnings;
   * resolves true when the user adds them to the session.
   */
  confirmGuest: (sessionId: number, check: GuestCheckResponse) => Promise<boolean>;
  /** this desk's settings (auto print, auto clear, idle) */
  settings?: () => Pick<TerminalSettings, 'autoPrint' | 'autoClearSec' | 'idleSec'>;
  beep?: (kind: BeepKind) => void;
  /** the screen was cleared (after a payment, idle, «مسح»): the page puts the focus back */
  onCleared?: (why: ClearReason) => void;
  /** today in Cairo (tests) */
  today?: () => string;
  /** where a payment sent without an answer is kept for the terminal session (sessionStorage in the app) */
  unconfirmedStore?: UnconfirmedStore;
  /**
   * A code no student has: the page tries it as a book's barcode (a label that is not an EAN — Code 128 — which the scan
   * router sends to the student lookup); resolves true when it was one (no «غير موجود», the card on screen stays).
   */
  unknownCode?: (q: string) => Promise<boolean>;
}

export type PosMessageKind = 'ok' | 'warn' | 'bad';
/** The line under the scan bar: a `pos.msg.<key>` text with its params, or an API error (Toast.message). */
export interface PosMessage {
  kind: PosMessageKind;
  key?: string;
  params?: Record<string, string | number>;
  error?: unknown;
}
export type ClearReason = 'manual' | 'auto' | 'idle';

/** The receipt of the last payment taken on this screen («إعادة طباعة الإيصال»). */
export interface PosCollected {
  paymentId: number;
  receiptNo: string;
  amount: number;
  studentId: number;
}

/** What the exams tab sends for one exam: the score or «غائب»; `note` only when the user changed it. */
export interface PosExamInput {
  score: number | null;
  absent: boolean;
  note?: string | null;
}

const KEYPAD_MAX_CHARS = 9;

/**
 * State of the reception screen «شاشة الاستقبال», free of Angular DI (unit-tested in pos.state.spec.ts, like
 * AttendanceSheetState): a scan or a search → the candidates, or the student's card; then
 *  - «تحصيل»: the amount (prefilled with what is due now), the method, a FIFO preview; one POST per collection with
 *    an Idempotency-Key that survives a failure (a retry can never charge twice) and is renewed for the next one; the
 *    receipt prints once (auto print) and the screen clears itself a few seconds later (auto clear). A payment sent
 *    without an answer (no connection, timeout, 5xx) keeps its key for the terminal session (UnconfirmedPayment): the
 *    next collection for that student reuses it, whatever was cleared or scanned meanwhile, and a notice says so;
 *  - «الحضور»: one student's check-in on a session of today (the server decides present / late), the switch present ↔
 *    late, and a guest visit to another group's session after the guest check and its dialog;
 *  - «التسميع والواجب»: one student's session marks (PATCH; the status is never touched);
 *  - «الاختبارات»: one exam row (PUT results with that row only; the note is sent only when changed).
 * The card is fetched again after every change (a check-in may add a per-session charge). Nothing of a student stays
 * on screen after the idle time.
 */
export class PosState {
  /** a lookup is in flight */
  readonly searching = signal(false);
  /** the lookup's students when it did not find exactly one (null = no list) */
  readonly candidates = signal<readonly PosCandidate[] | null>(null);
  readonly more = signal(false);
  readonly card = signal<PosStudentCard | null>(null);
  /** a candidate's card is being fetched */
  readonly opening = signal<number | null>(null);
  readonly message = signal<PosMessage | null>(null);

  /* «تحصيل» */
  readonly amountText = signal('');
  readonly method = signal('cash');
  readonly reference = signal('');
  private readonly submission: CollectSubmission<CollectPaymentResponse>;
  /** the payment taken on this card (shown with «إعادة طباعة الإيصال» until the amount is edited) */
  readonly collected = signal<PosCollected | null>(null);
  /** 409 idempotency_mismatch: this key already recorded another payment */
  readonly mismatch = signal<PaymentMismatch | null>(null);
  /** a payment sent without an answer: it may be recorded (its key is reused for that student, a notice shows it) */
  readonly unconfirmed = signal<UnconfirmedPayment | null>(null);
  readonly amount = computed(() => {
    const n = parseMoney(this.amountText());
    return n !== null && n > 0 ? round2(n) : 0;
  });
  /** FIFO over the open charges like the server (preview only), what is still due after it, what becomes credit */
  readonly preview = computed(() => previewFifo(this.card()?.money?.installments ?? [], this.amount(), this.today()));

  /* «الحضور» / «التسميع والواجب» / «الاختبارات» */
  /** the session whose check-in (or guest check) is in flight */
  readonly checkingIn = signal<number | null>(null);
  readonly savingMarks = signal<number | null>(null);
  /** scores the server refused, by `${sessionId}:${field}` */
  readonly marksRejected = signal<ReadonlyMap<string, MarkRejectCode>>(new Map());
  readonly savingExam = signal<number | null>(null);
  readonly examRejected = signal<ReadonlyMap<number, ExamResultRejectCode>>(new Map());

  private seq = 0;
  /** a scan (or a candidate opened) while a payment is being sent: done once it is answered */
  private queued: (() => void) | null = null;
  private readonly unconfirmedStore: UnconfirmedStore;
  private autoClearTimer: ReturnType<typeof setTimeout> | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;

  constructor(private readonly deps: PosStateDeps) {
    this.unconfirmedStore = deps.unconfirmedStore ?? memoryUnconfirmedStore();
    this.unconfirmed.set(this.unconfirmedStore.read());
    this.submission = new CollectSubmission<CollectPaymentResponse>(() => this.freshKey());
  }

  /**
   * The key of a new collection: the unconfirmed attempt's own key while its student is on screen (the server answers
   * with the payment it may already have recorded), else a new one.
   */
  private freshKey(): string {
    const u = this.unconfirmed();
    return u && u.studentId === this.card()?.student.id ? u.key : this.deps.newKey();
  }

  private setUnconfirmed(value: UnconfirmedPayment | null) {
    this.unconfirmed.set(value);
    this.unconfirmedStore.write(value);
  }

  /** the unconfirmed attempt belongs to the student on screen (the card shows the notice) */
  readonly unconfirmedHere = computed(() => {
    const u = this.unconfirmed();
    return !!u && u.studentId === this.card()?.student.id;
  });

  /** a payment is being sent (the collect button waits; scans wait for it) */
  readonly paymentPending = computed(() => this.submission.pending());
  /** the current collection's idempotency key (kept after a failure, renewed for the next collection) */
  get idempotencyKey(): string {
    return this.submission.idempotencyKey;
  }
  /** nothing to show: no card, no list */
  readonly empty = computed(() => !this.card() && !this.candidates());

  /* ------------------------------------------------------------------ lookup */

  /**
   * A scan or the search box: the code (the server also undoes the Arabic layout), national ID, mobile or name. One
   * student → the card at once; several → the list; none → a message. A scan while a payment is being sent waits
   * for it (the payment's card must not change under it).
   */
  lookup(raw: string): void {
    const q = raw.trim().slice(0, POS_LIMITS.queryMax);
    if (!q || this.disposed) return;
    if (this.submission.pending()) {
      this.queued = () => this.lookup(q);
      return;
    }
    const seq = ++this.seq;
    this.searching.set(true);
    this.message.set(null);
    this.deps.api.lookup(q).subscribe({
      next: (r) => {
        if (seq !== this.seq) return;
        this.searching.set(false);
        // a payment started meanwhile (on the card still shown): its card stays until it is answered
        if (this.submission.pending()) {
          this.queued = () => this.lookup(q);
          return;
        }
        if (r.card) {
          this.show(r.card, true);
          this.beep('success');
        } else if (r.candidates.length) {
          this.resetStudent();
          this.candidates.set(r.candidates);
          this.more.set(r.more);
          this.message.set({ kind: 'warn', key: 'many', params: { n: r.candidates.length } });
          this.armIdle();
        } else if (this.deps.unknownCode) {
          void this.tryAsItem(q, seq);
        } else {
          this.notFound(q);
        }
      },
      error: (e) => {
        if (seq !== this.seq) return;
        this.searching.set(false);
        this.message.set({ kind: 'bad', error: e });
        this.beep('error');
      },
    });
  }

  /** Nobody has this code: maybe a book's label (deps.unknownCode); «غير موجود» when it is not one either. */
  private async tryAsItem(q: string, seq: number): Promise<void> {
    let taken = false;
    try {
      taken = await this.deps.unknownCode!(q);
    } catch {
      taken = false;
    }
    if (seq !== this.seq || this.disposed || taken) return;
    this.notFound(q);
  }

  private notFound(q: string): void {
    this.resetStudent();
    this.message.set({ kind: 'bad', key: 'notFound', params: { q } });
    this.beep('error');
  }

  /** A candidate from the list (or «بحث بالاسم»): fetch its card. */
  open(studentId: number): void {
    if (this.disposed) return;
    if (this.submission.pending()) {
      this.queued = () => this.open(studentId);
      return;
    }
    const seq = ++this.seq;
    this.opening.set(studentId);
    this.message.set(null);
    this.deps.api.student(studentId).subscribe({
      next: (card) => {
        if (seq !== this.seq) return;
        this.opening.set(null);
        if (this.submission.pending()) {
          this.queued = () => this.open(studentId);
          return;
        }
        this.show(card, true);
      },
      error: (e) => {
        if (seq !== this.seq) return;
        this.opening.set(null);
        this.message.set({ kind: 'bad', error: e });
        this.beep('error');
      },
    });
  }

  /** The card again (after a change): only while the same student is shown. */
  async reloadCard(): Promise<void> {
    const id = this.card()?.student.id;
    if (!id || this.disposed) return;
    const seq = this.seq;
    try {
      const card = await firstValueFrom(this.deps.api.student(id));
      if (seq === this.seq && this.card()?.student.id === id) this.card.set(card);
    } catch {
      /* the screen keeps the card it has; the next action says what is wrong */
    }
  }

  private show(card: PosStudentCard, fresh: boolean) {
    const same = this.card()?.student.id === card.student.id;
    this.candidates.set(null);
    this.more.set(false);
    this.card.set(card);
    if (fresh && !same) this.resetForms(card);
    this.cancelAutoClear();
    this.armIdle();
  }

  /** Forms of a new student: the amount due now, cash, no result shown, a new idempotency key. */
  private resetForms(card: PosStudentCard | null) {
    const due = card?.money?.balance.dueNow ?? 0;
    this.amountText.set(due > 0 ? String(round2(due)) : '');
    this.method.set('cash');
    this.reference.set('');
    this.collected.set(null);
    this.mismatch.set(null);
    this.submission.next();
    this.marksRejected.set(new Map());
    this.examRejected.set(new Map());
  }

  private resetStudent() {
    this.card.set(null);
    this.candidates.set(null);
    this.more.set(false);
    this.resetForms(null);
    this.cancelAutoClear();
  }

  /**
   * «مسح», the auto clear after a payment, or the idle time: nothing of the student stays on screen. A payment or a
   * check-in in flight is never cut: an automatic clear waits for it.
   */
  clear(why: ClearReason = 'manual'): void {
    const busy = this.submission.pending() || (why !== 'manual' && this.checkingIn() !== null);
    if (busy) {
      if (why === 'idle') this.armIdle();
      else if (why === 'auto') this.armAutoClear();
      return;
    }
    this.seq++;
    this.searching.set(false);
    this.opening.set(null);
    this.resetStudent();
    this.message.set(null);
    this.clearIdle();
    this.deps.onCleared?.(why);
  }

  /** A touch or a key on the screen: the auto clear is off (someone is working) and the idle time starts again. */
  activity(): void {
    this.cancelAutoClear();
    if (!this.empty()) this.armIdle();
  }

  dispose(): void {
    this.disposed = true;
    this.cancelAutoClear();
    this.clearIdle();
    this.submission.detach();
  }

  /* ------------------------------------------------------------------ «تحصيل» */

  /**
   * The keypad and the keyboard: digits (Arabic-Indic too), one decimal point, ⌫, C. After a payment the first key
   * starts a new collection from nothing (a digit is that digit, «.» is «0.», ⌫ / C empty it): it never edits the amount
   * just collected.
   */
  press(key: string): void {
    const k = toLatinDigits(key);
    const current = this.collected() ? '' : this.amountText();
    let next = current;
    if (k === 'Backspace' || k === 'back') next = current.slice(0, -1);
    else if (k === 'Escape' || k === 'clear' || k === 'Delete') next = '';
    else if (/^[0-9]$/.test(k)) {
      if (current.length >= KEYPAD_MAX_CHARS) return;
      // two decimals at most; a leading zero is replaced
      if (/\.\d{2}$/.test(current)) return;
      next = current === '0' ? k : current + k;
    } else if (k === '.' || k === '٫' || k === ',') {
      if (current.includes('.')) return;
      next = (current || '0') + '.';
    } else return;
    this.setAmountText(next);
  }

  /** A quick amount chip (what is due now, the overdue, a round sum). */
  setAmount(n: number): void {
    if (!(n > 0)) return;
    this.setAmountText(String(round2(n)));
  }

  setAmountText(text: string): void {
    this.startNew();
    this.amountText.set(text);
  }

  setMethod(method: string): void {
    if (method === this.method()) return;
    this.startNew();
    this.method.set(method);
  }

  setReference(text: string): void {
    this.startNew();
    this.reference.set(text);
  }

  /**
   * The user changes the collection after a payment: a new collection, with a new idempotency key and no amount (the
   * one just collected is never offered again by itself).
   */
  private startNew() {
    if (this.collected() && this.submission.next()) {
      this.collected.set(null);
      this.mismatch.set(null);
      this.amountText.set('');
    }
  }

  /** «تحصيل وطباعة» can be pressed: a student, an amount, not sending, no payment on screen. */
  readonly canCollect = computed(() => !!this.card() && this.amount() > 0 && !this.submission.pending() && !this.collected());

  /**
   * «تحصيل وطباعة»: one POST (double taps send one request); on success the receipt prints once (auto print), the
   * card is fetched again and the screen clears itself after the auto clear time. Returns false when refused.
   */
  collect(): boolean {
    const card = this.card();
    if (!card || !this.canCollect() || this.disposed) return false;
    const studentId = card.student.id;
    const amount = this.amount();
    const method = this.method();
    const body: CollectPaymentRequest = {
      studentId, amount, method, reference: method !== 'cash' ? this.reference().trim() || null : null,
    };
    this.mismatch.set(null);
    this.message.set(null);
    let sentKey = '';
    return this.submission.submit((key) => {
      sentKey = key;
      return this.deps.api.collect(body, key).pipe(tap((r) => this.collectedOk(r, studentId, amount)));
    }, {
      error: (e) => {
        const m = paymentMismatch(e);
        this.mismatch.set(m);
        if (m && this.unconfirmed()?.studentId === studentId) {
          // the earlier attempt WAS recorded: the mismatch shows its receipt
          this.setUnconfirmed(null);
        } else if (!m && isUnconfirmedFailure(e)) {
          // no answer: the server may have recorded it — this key is reused for this student until we know
          this.setUnconfirmed({ key: sentKey, studentId, studentName: card.student.name, amount, method, at: new Date().toISOString() });
        }
        this.message.set(m ? { kind: 'bad', key: 'mismatch', params: { receiptNo: m.receiptNo ?? '—' } } : { kind: 'bad', error: e });
        this.beep('error');
        this.runQueued();
      },
    });
  }

  private collectedOk(r: CollectPaymentResponse, studentId: number, amount: number) {
    const settings = this.settings();
    // the student's earlier unanswered attempt went out with this same key: now we know what was recorded
    if (this.unconfirmed()?.studentId === studentId) this.setUnconfirmed(null);
    // the money is taken: its receipt prints whatever the screen shows by now
    if (settings.autoPrint) this.deps.printReceipt(r.paymentId);
    this.beep('success');
    if (this.card()?.student.id === studentId) {
      this.collected.set({ paymentId: r.paymentId, receiptNo: r.receiptNo, amount, studentId });
      this.message.set({ kind: 'ok', key: 'collected', params: { receiptNo: r.receiptNo } });
      void this.reloadCard();
      this.armAutoClear();
    } else {
      // another student is on screen by now: their collection starts clean (CollectSubmission shows this result first)
      queueMicrotask(() => this.submission.next());
    }
    queueMicrotask(() => this.runQueued());
  }

  /** «إعادة طباعة الإيصال» of the payment on screen. */
  reprint(): void {
    const c = this.collected();
    if (c) this.deps.printReceipt(c.paymentId);
  }

  /**
   * After a 409 idempotency_mismatch the cashier confirms this is really another payment: a new key, so the next
   * «تحصيل» records it as a new payment.
   */
  recordAsNew(): void {
    if (this.submission.pending()) return;
    if (this.unconfirmedHere()) this.setUnconfirmed(null);
    if (this.submission.next()) this.mismatch.set(null);
  }

  /**
   * «تمت مراجعة الحساب»: the cashier checked the student's account after an unanswered payment (recorded or not), so the
   * next collection is a new one, with a new key.
   */
  dismissUnconfirmed(): void {
    if (this.submission.pending()) return;
    const here = this.unconfirmedHere();
    this.setUnconfirmed(null);
    if (here) this.submission.next();
  }

  private runQueued() {
    const run = this.queued;
    this.queued = null;
    run?.();
  }

  /* ------------------------------------------------------------------ «الحضور» */

  /**
   * The student's check-in on a session of today; `switchTo` changes a present mark to late or back. `guest`: a session
   * of another group (picked from the day's sessions): the guest check first, then its dialog. A plain check-in the
   * server answers with 409 guest_unconfirmed takes the same path. The card is fetched again afterwards.
   */
  async checkIn(sessionId: number, opts: { switchTo?: 'present' | 'late'; guest?: boolean; groupName?: string } = {}): Promise<CheckInResponse | null> {
    const card = this.card();
    if (!card || this.checkingIn() !== null || this.disposed) return null;
    const studentId = card.student.id;
    const group = opts.groupName ?? card.sessions.find((s) => s.sessionId === sessionId)?.groupName ?? '';
    this.checkingIn.set(sessionId);
    this.message.set(null);
    try {
      let confirmed = false;
      if (opts.guest) {
        const g = await this.guestFlow(sessionId, studentId);
        if (g === null) return null;
        confirmed = g === 'guest';
      }
      const body = (guestConfirmed: boolean): CheckInRequest => ({
        studentId, ...(guestConfirmed ? { guestConfirmed: true } : {}), ...(opts.switchTo ? { switchTo: opts.switchTo } : {}),
      });
      let res: CheckInResponse;
      try {
        res = await firstValueFrom(this.deps.api.checkIn(sessionId, body(confirmed)));
      } catch (e) {
        if (apiErrorCode(e) !== 'guest_unconfirmed' || confirmed) throw e;
        const g = await this.guestFlow(sessionId, studentId);
        if (g === null) return null;
        res = await firstValueFrom(this.deps.api.checkIn(sessionId, body(g === 'guest')));
      }
      this.checkInMessage(res, group);
      await this.reloadCard();
      return res;
    } catch (e) {
      this.message.set({ kind: 'bad', error: e });
      this.beep('error');
      return null;
    } finally {
      this.checkingIn.set(null);
    }
  }

  /** 'member': check in as usual; 'guest': confirmed in the dialog; null: cancelled (or the card changed meanwhile). */
  private async guestFlow(sessionId: number, studentId: number): Promise<'member' | 'guest' | null> {
    const check = await firstValueFrom(this.deps.api.guestCheck(sessionId, { studentId }));
    if (check.memberState === 'member') return 'member';
    const ok = await this.deps.confirmGuest(sessionId, check);
    if (!ok || this.card()?.student.id !== studentId) return null;
    return 'guest';
  }

  private checkInMessage(res: CheckInResponse, group: string) {
    const params = { group, status: res.status };
    if (res.result === 'already') {
      this.message.set({ kind: 'warn', key: 'already', params });
      this.beep('warn');
    } else if (res.result === 'switched') {
      this.message.set({ kind: 'ok', key: 'switched', params });
      this.beep('success');
    } else {
      this.message.set({ kind: res.status === 'late' ? 'warn' : 'ok', key: res.guest ? 'checkedInGuest' : 'checkedIn', params });
      this.beep(res.status === 'late' ? 'warn' : 'success');
    }
  }

  /* ------------------------------------------------------------------ «التسميع والواجب» */

  /** The session's marks of the student: only the boxes the user changed (null clears one). */
  async saveMarks(session: PosSession, body: StudentSessionMarksRequest): Promise<boolean> {
    const card = this.card();
    const fields = (Object.keys(body) as MarkField[]).filter((f) => body[f] !== undefined);
    if (!card || !fields.length || this.savingMarks() !== null || this.disposed) return false;
    this.savingMarks.set(session.sessionId);
    this.message.set(null);
    try {
      const res = await firstValueFrom(this.deps.api.studentMarks(session.sessionId, card.student.id, body));
      const refused = res.marksRejected ?? [];
      this.marksRejected.update((map) => {
        const next = new Map(map);
        for (const f of fields) next.delete(`${session.sessionId}:${f}`);
        for (const r of refused) next.set(`${session.sessionId}:${r.field}`, r.code);
        return next;
      });
      if (refused.length) {
        this.message.set({ kind: 'warn', key: `marksRejected.${refused[0]!.code}`, params: { group: session.groupName } });
        this.beep('warn');
      } else {
        this.message.set({ kind: 'ok', key: 'marksSaved', params: { group: session.groupName } });
        this.beep('success');
      }
      await this.reloadCard();
      return !refused.length;
    } catch (e) {
      this.message.set({ kind: 'bad', error: e });
      this.beep('error');
      return false;
    } finally {
      this.savingMarks.set(null);
    }
  }

  /* ------------------------------------------------------------------ «الاختبارات» */

  /**
   * One exam row of the student (PUT results with that row only, under the server's exam lock). The note goes only
   * when the user changed it: an omitted note keeps the one typed on the exam sheet.
   */
  async saveExam(exam: PosExam, input: PosExamInput): Promise<boolean> {
    const card = this.card();
    if (!card || this.savingExam() !== null || this.disposed) return false;
    const row: ExamResultInput = { studentId: card.student.id, score: input.absent ? null : input.score, absent: input.absent };
    if (input.note !== undefined && (input.note ?? '') !== (exam.note ?? '')) row.note = input.note;
    this.savingExam.set(exam.examId);
    this.message.set(null);
    try {
      const res = await firstValueFrom(this.deps.api.examResults(exam.examId, { results: [row] }));
      const refused = res.rejected.find((r) => r.studentId === card.student.id);
      this.examRejected.update((map) => {
        const next = new Map(map);
        if (refused) next.set(exam.examId, refused.code);
        else next.delete(exam.examId);
        return next;
      });
      if (refused) {
        this.message.set({ kind: 'warn', key: `examRejected.${refused.code}`, params: { exam: exam.title, max: res.maxScore } });
        this.beep('warn');
      } else {
        this.message.set({ kind: 'ok', key: res.removed ? 'examCleared' : 'examSaved', params: { exam: exam.title } });
        this.beep('success');
      }
      await this.reloadCard();
      return !refused;
    } catch (e) {
      this.message.set({ kind: 'bad', error: e });
      this.beep('error');
      return false;
    } finally {
      this.savingExam.set(null);
    }
  }

  /* ------------------------------------------------------------------ timers */

  private settings(): Pick<TerminalSettings, 'autoPrint' | 'autoClearSec' | 'idleSec'> {
    return this.deps.settings?.() ?? TERMINAL_DEFAULTS;
  }

  private today(): string {
    return this.deps.today?.() ?? cairoToday();
  }

  private beep(kind: BeepKind) {
    this.deps.beep?.(kind);
  }

  private armAutoClear() {
    this.cancelAutoClear();
    const sec = this.settings().autoClearSec;
    if (sec > 0 && !this.disposed) this.autoClearTimer = setTimeout(() => this.clear('auto'), sec * 1000);
  }

  private cancelAutoClear() {
    if (this.autoClearTimer) clearTimeout(this.autoClearTimer);
    this.autoClearTimer = null;
  }

  private armIdle() {
    this.clearIdle();
    const sec = this.settings().idleSec;
    if (sec > 0 && !this.disposed) this.idleTimer = setTimeout(() => this.clear('idle'), sec * 1000);
  }

  private clearIdle() {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
  }
}

/** A session's tile: can the student be checked in on it now (not cancelled, not marked yet or absent). */
export function canCheckIn(s: Pick<PosSession, 'phase' | 'status'>): boolean {
  return s.phase !== 'cancelled' && (s.status === null || s.status === 'absent');
}

/** present ↔ late on a checked-in tile. */
export function switchTarget(status: AttendanceStatus | null): 'present' | 'late' | null {
  return status === 'present' ? 'late' : status === 'late' ? 'present' : null;
}
