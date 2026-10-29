import {
  ChangeDetectionStrategy, Component, DOCUMENT, DestroyRef, ElementRef, Injector, computed, effect, inject, signal, untracked, viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { TuiKeypad } from '@taiga-ui/addon-mobile';
import { TuiButton, TuiHint, TuiIcon, TuiInput, TuiLabel, TuiLoader, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import {
  EFFECTIVE_ATTENDANCE_STATUS, MARK_FIELDS, PAYMENT_METHODS, TID, canCollectAtPos, formatScore, isTeacherLimited,
  toArabicDigits, userCan,
  type MarkField, type PosExam, type PosSession, type PosStudentCard, type SelectionOption, type SessionCard, type StudentSessionMarksRequest,
} from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';
import { AppContext } from '../../core/context/app-context';
import { ConfirmService } from '../../core/feedback/confirm.dialog';
import { Toast } from '../../core/feedback/toast.service';
import { I18N_PIPES, ltrNumber } from '../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { PageTitle } from '../../core/layout/page-title.service';
import { TourService } from '../../core/tour/tour.service';
import { EcmsDialogs } from '../../core/ui/dialogs';
import { parseNumberText } from '../../shared/forms/number-text';
import { AttendanceApi } from '@ecms/client/attendance/attendance-api';
import { openGuestDialog } from '../attendance/guest.dialog';
import { ExamsApi } from '../marks/exams-api';
import { BillingApi, newIdempotencyKey } from '../payments/billing-api';
import { ReceiptDocument } from '../payments/receipt-document';
import { Beeper } from '@ecms/client/pos/beep';
import { CashierSlip } from './cashier-slip';
import { PosCandidates } from './pos-candidates';
import { PosStudent } from './pos-student';
import { PosApi } from '@ecms/client/pos/pos-api';
import { PosPrinter } from './pos-printer';
import { PosState, canCheckIn, switchTarget, type PosMessage } from '@ecms/client/pos/pos.state';
import { ScanRouter } from '@ecms/client/pos/scan-router';
import { ScreenWakeLock, browserWakeLock } from '@ecms/client/pos/wake-lock';
import { AutoFullscreen, fullscreenTarget } from './auto-fullscreen';
import { StudentPickDialog } from './student-pick.dialog';
import { SummaryDialog, type SummaryDialogData } from './summary.dialog';
import { TerminalDialog } from './terminal.dialog';
import { sessionUnconfirmedStore } from '@ecms/client/pos/unconfirmed-payment';
import { readTerminalSettings, writeTerminalSettings, type TerminalSettings } from '@ecms/client/pos/terminal-settings';

export type PosTab = 'collect' | 'attendance' | 'marks' | 'exams';
const TAB_ICON: Record<PosTab, string> = { collect: '@tui.banknote', attendance: '@tui.clipboard-check', marks: '@tui.notebook-pen', exams: '@tui.file-pen-line' };
const KEYPAD_DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;
const QUICK_AMOUNTS = [50, 100, 200, 500] as const;
const AMOUNT_KEY = /^([0-9٠-٩.٫,]|Backspace|Delete|Escape)$/;

interface ExamDraft {
  score: string;
  absent: boolean;
  note: string;
  noteTouched: boolean;
}

/**
 * /pos — «شاشة الاستقبال», the front desk's touch screen (full screen, outside the shell). A scan anywhere on the page
 * (ScanRouter), the scan bar or «بحث بالاسم» opens the student's card; then the big tabs, each shown only with its
 * permission: «تحصيل» (keypad, quick amounts, methods, the red «تحصيل وطباعة» — the receipt prints silently on a
 * --kiosk-printing browser), «الحضور» (today's sessions: check-in, present ↔ late, another group's session as a
 * guest), «التسميع والواجب», «الاختبارات». The header: the user, the clock, «ملخص اليوم», this desk's settings, full
 * screen, «الرجوع إلى النظام» and sign out. The logic lives in PosState (unit-tested); printing in PosPrinter.
 */
@Component({
  selector: 'ecms-pos',
  imports: [
    TuiButton, TuiButtonLoading, TuiHint, TuiIcon, TuiInput, TuiKeypad, TuiLabel, TuiLoader, TuiTextfield, TranslocoDirective,
    ReceiptDocument, CashierSlip, PosStudent, PosCandidates, ...I18N_PIPES,
  ],
  // the receipt needs the payments texts before a silent print; the guest dialog's title is an attendance text
  providers: [provideTranslocoScope('pos', 'payments', 'attendance'), PosPrinter],
  templateUrl: './pos.page.html',
  styleUrl: './pos.page.scss',
  host: { '(pointerdown)': 'onPointer()', '(keydown)': 'onPointer()' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PosPage {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly ctx = inject(AppContext);
  protected readonly i18n = inject(I18nService);
  private readonly toast = inject(Toast);
  private readonly confirm = inject(ConfirmService);
  private readonly dialogs = inject(EcmsDialogs);
  private readonly injector = inject(Injector);
  private readonly destroyRef = inject(DestroyRef);
  private readonly doc = inject(DOCUMENT);
  private readonly tours = inject(TourService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly posApi = inject(PosApi);
  private readonly billing = inject(BillingApi);
  private readonly attendanceApi = inject(AttendanceApi);
  private readonly examsApi = inject(ExamsApi);
  protected readonly printer = inject(PosPrinter);
  protected readonly TID = TID;
  protected readonly digits = KEYPAD_DIGITS;
  protected readonly tabIcon = TAB_ICON;

  /** this desk's settings (localStorage) */
  readonly terminal = signal<TerminalSettings>(readTerminalSettings());
  private readonly beeper = new Beeper(() => this.terminal().beep);
  /** dialogs this page opened that are still open: scans wait for them */
  private readonly dialogsOpen = signal(0);
  private heldScan: string | null = null;

  protected readonly state = new PosState({
    api: {
      lookup: (q) => this.posApi.lookup(q),
      student: (id) => this.posApi.student(id),
      collect: (req, key) => this.billing.collect(req, key),
      checkIn: (sessionId, body) => this.attendanceApi.checkIn(sessionId, body),
      guestCheck: (sessionId, q) => this.attendanceApi.guestCheck(sessionId, q),
      studentMarks: (sessionId, studentId, body) => this.attendanceApi.studentMarks(sessionId, studentId, body),
      examResults: (examId, body) => this.examsApi.save(examId, body),
    },
    newKey: newIdempotencyKey,
    unconfirmedStore: sessionUnconfirmedStore(),
    printReceipt: (paymentId) => this.printer.receipt(paymentId),
    confirmGuest: (sessionId, check) => this.withDialog(async () =>
      !!(await openGuestDialog(this.dialogs, this.i18n.t('attendance.guest.title'), { sessionId, check, onSheet: new Set() }, this.destroyRef))),
    settings: () => this.terminal(),
    beep: (kind) => this.beeper.play(kind),
    onCleared: () => this.afterClear(),
  });

  /* ---------- who may do what ---------- */
  private readonly user = this.auth.user;
  readonly canCollect = computed(() => canCollectAtPos(this.user()));
  readonly canMark = computed(() => this.auth.can('attendance:mark'));
  readonly canExam = computed(() => this.auth.can('exam:mark'));
  /** «ملخص اليوم»: payment:collect or payment:refund, never a teacher-limited user */
  readonly canSummary = computed(() => {
    const u = this.user();
    return !!u && !isTeacherLimited(u) && (userCan(u, 'payment:collect') || userCan(u, 'payment:refund'));
  });
  /** «بحث بالاسم» searches the student list (student:read) */
  readonly canPick = computed(() => this.auth.can('student:read'));

  /* ---------- header ---------- */
  readonly operator = computed(() => this.user()?.name ?? '');
  readonly centerName = computed(() => this.i18n.l(this.ctx.displayName()));
  readonly logo = computed(() => this.ctx.logoUrl());
  readonly now = signal(new Date());
  readonly fullscreen = signal(false);
  private readonly wakeLock = new ScreenWakeLock(browserWakeLock(inject(DOCUMENT).defaultView));
  /** full screen by default (device setting «ملء الشاشة تلقائيًا»); leaving it by hand is respected until the next opening */
  private readonly autoFullscreen = new AutoFullscreen(inject(DOCUMENT), { sticky: false });

  /* ---------- the card and its tabs ---------- */
  readonly card = this.state.card;
  readonly tabs = computed<PosTab[]>(() => {
    const c = this.card();
    const out: PosTab[] = [];
    if (this.canCollect()) out.push('collect');
    if (this.canMark()) out.push('attendance');
    if (this.canMark() && c && (c.marks.recitation.enabled || c.marks.homework.enabled)) out.push('marks');
    if (this.canExam()) out.push('exams');
    return out;
  });
  readonly tab = signal<PosTab>('collect');
  readonly activeTab = computed<PosTab | null>(() => (this.tabs().includes(this.tab()) ? this.tab() : (this.tabs()[0] ?? null)));

  /* ---------- «تحصيل» ---------- */
  private readonly center = toSignal(this.billing.centerSettings(), { initialValue: null });
  readonly methods = computed<SelectionOption[]>(() => {
    const enabled = this.center()?.paymentMethods;
    const list = enabled?.length ? PAYMENT_METHODS.filter((m) => enabled.includes(m.value)) : PAYMENT_METHODS;
    return list.length ? list : PAYMENT_METHODS;
  });
  /** the amount as typed, in the user's numerals, read left to right */
  readonly amountShown = computed(() => {
    const t = this.state.amountText() || '0';
    const s = this.i18n.numerals() === 'arab' ? toArabicDigits(t) : t;
    return this.i18n.lang() === 'ar' ? ltrNumber(s) : s;
  });
  readonly quick = computed(() => {
    const m = this.card()?.money;
    const out: { label: string | null; amount: number }[] = [];
    if (m && m.balance.dueNow > 0) out.push({ label: 'quickDue', amount: m.balance.dueNow });
    if (m && m.balance.totalOpen > m.balance.dueNow) out.push({ label: 'quickOpen', amount: m.balance.totalOpen });
    for (const n of QUICK_AMOUNTS) if (!out.some((o) => o.amount === n)) out.push({ label: null, amount: n });
    return out.slice(0, 4);
  });

  /* ---------- «الحضور»: another group's session ---------- */
  readonly otherOpen = signal(false);
  readonly otherLoading = signal(false);
  readonly otherSessions = signal<SessionCard[] | null>(null);

  /* ---------- «التسميع والواجب» / «الاختبارات» drafts (what the user typed, not saved yet) ---------- */
  readonly marksDraft = signal<Readonly<Record<string, string>>>({});
  readonly examDraft = signal<Readonly<Record<number, ExamDraft>>>({});
  protected readonly markFields = MARK_FIELDS;

  private readonly scanBox = viewChild<ElementRef<HTMLInputElement>>('scanBox');

  constructor() {
    inject(PageTitle).setKey('nav.pos');
    // «الجولة الإرشادية»: never start a tour by itself while a student is open (a collection may be under way)
    this.tours.setBusy('pos', () => !!this.card() || this.state.paymentPending());
    this.destroyRef.onDestroy(() => this.tours.setBusy('pos', null));
    const scans = new ScanRouter({
      onScan: (text) => this.onScan(text),
      onType: (key) => this.onType(key),
      gapMs: () => this.terminal().scanGapMs,
      // the score, note and reference boxes of the tabs: a scan typed into one is still a scan (the box keeps its text)
      fieldScan: (t) => !!(t as Element | null)?.closest?.('.pos .panel'),
      // «تحصيل»: fast digits are the cashier typing an amount
      digitsAreTyping: () => this.amountIsTarget(),
    });
    const detach = scans.attach(this.doc);

    this.printer.attach({
      slot: () => this.host.nativeElement.querySelector(`[data-testid="${TID.pos.printSlot}"]`),
      paper: () => this.terminal().paper,
      onError: (e) => this.state.message.set({ kind: 'bad', key: 'printFailed', params: { reason: this.toast.message(e) } }),
      fullscreen: this.autoFullscreen,
    });

    // a new student: back to the first tab, nothing typed for the previous one
    let shownId: number | null = null;
    effect(() => {
      const id = this.card()?.student.id ?? null;
      untracked(() => {
        if (id === shownId) return;
        shownId = id;
        this.tab.set(this.tabs()[0] ?? 'collect');
        this.marksDraft.set({});
        this.examDraft.set({});
        this.otherOpen.set(false);
        this.otherSessions.set(null);
      });
    });

    // a scan held while a dialog or a check-in was busy goes once both are done
    effect(() => {
      if (this.dialogsOpen() > 0 || this.state.checkingIn() !== null) return;
      untracked(() => {
        const q = this.heldScan;
        this.heldScan = null;
        if (q) this.state.lookup(q);
      });
    });

    const clock = setInterval(() => this.now.set(new Date()), 15_000);
    const onFullscreen = () => this.fullscreen.set(!!this.doc.fullscreenElement);
    const onVisible = () => {
      if (this.doc.visibilityState === 'visible') void this.wakeLock.request();
    };
    this.doc.addEventListener('fullscreenchange', onFullscreen);
    this.doc.addEventListener('visibilitychange', onVisible);
    onFullscreen();
    void this.wakeLock.request();
    if (this.terminal().autoFullscreen) this.autoFullscreen.start();

    this.destroyRef.onDestroy(() => {
      detach();
      clearInterval(clock);
      this.doc.removeEventListener('fullscreenchange', onFullscreen);
      this.doc.removeEventListener('visibilitychange', onVisible);
      this.state.dispose();
      this.printer.destroy();
      this.beeper.close();
      this.wakeLock.release();
      this.autoFullscreen.stop();
    });
  }

  /* ------------------------------------------------------------------ scanning and typing */

  private onScan(text: string) {
    this.state.activity();
    if (this.dialogsOpen() > 0 || this.state.checkingIn() !== null) {
      this.heldScan = text; // after the dialog (the guest dialog holds the focus)
      return;
    }
    this.state.lookup(text);
  }

  /** the keypad's amount takes the keyboard's digits («تحصيل» on a card, no dialog open) */
  private amountIsTarget(): boolean {
    return !!this.card() && this.activeTab() === 'collect' && this.canCollect() && this.dialogsOpen() === 0
      && !this.doc.activeElement?.closest('tui-dialog');
  }

  /** A person typing outside the fields: digits edit the amount on «تحصيل»; anything else goes to the scan box. */
  private onType(key: string) {
    this.state.activity();
    if (this.dialogsOpen() > 0 || this.doc.activeElement?.closest('tui-dialog')) return;
    if (this.amountIsTarget() && AMOUNT_KEY.test(key)) {
      this.state.press(key);
      return;
    }
    if (key.length > 2 || key === ' ') return;
    const box = this.scanBox()?.nativeElement;
    if (!box) return;
    box.value += key;
    box.focus();
  }

  protected submitScan(input: HTMLInputElement) {
    const text = input.value;
    input.value = '';
    input.blur(); // the keyboard and the scanner go back to the page (amount keys, the next scan)
    this.state.activity();
    this.state.lookup(text);
  }

  protected onPointer() {
    this.state.activity();
  }

  protected clear() {
    this.state.clear('manual');
  }

  private afterClear() {
    const box = this.scanBox()?.nativeElement;
    if (box) box.value = '';
    // nothing keeps the focus: the next scan is caught by the page
    (this.doc.activeElement as HTMLElement | null)?.blur?.();
  }

  /* ------------------------------------------------------------------ header actions */

  async openSummary() {
    if (!this.canSummary()) return;
    const data: SummaryDialogData = {
      load: () => this.posApi.summary(),
      print: (s) => this.printer.slip(s, this.centerName(), this.center()?.receiptPaper ?? null),
    };
    await this.withDialog(() => this.dialogs.open<void, SummaryDialogData>(SummaryDialog, {
      data, label: this.i18n.t('pos.summary.title'), size: 'l', injector: this.injector, destroyRef: this.destroyRef,
    }));
  }

  async openTerminal() {
    const result = await this.withDialog(() => this.dialogs.open<TerminalSettings, TerminalSettings>(TerminalDialog, {
      data: this.terminal(), label: this.i18n.t('pos.terminal.title'), size: 'm', injector: this.injector, destroyRef: this.destroyRef,
    }));
    if (!result) return;
    const { settings, stored } = writeTerminalSettings(result);
    this.terminal.set(settings);
    if (settings.autoFullscreen) this.autoFullscreen.start();
    else this.autoFullscreen.stop(false);
    if (stored) this.toast.success(this.i18n.t('pos.msg.settingsSaved'));
    else this.toast.error({ message: this.i18n.t('pos.terminal.notStored') });
  }

  async searchByName() {
    if (!this.canPick()) return;
    const id = await this.withDialog(() => this.dialogs.open<number>(StudentPickDialog, {
      label: this.i18n.t('pos.scan.pickTitle'), size: 'm', injector: this.injector, destroyRef: this.destroyRef,
    }));
    if (id) this.state.open(id);
  }

  /** «؟»: this screen's tour */
  tour(): void {
    void this.tours.startPage();
  }

  async toggleFullscreen() {
    try {
      if (this.doc.fullscreenElement) await this.doc.exitFullscreen();
      else await fullscreenTarget(this.doc).requestFullscreen?.();
    } catch {
      /* not allowed here (an iframe, an old browser) */
    }
  }

  back() {
    void this.router.navigateByUrl('/');
  }

  async logout() {
    const ok = await this.withDialog(() => this.confirm.ask({
      title: this.i18n.t('pos.header.logoutTitle'), message: this.i18n.t('pos.header.logoutBody'),
      confirmText: this.i18n.t('pos.header.logout'), icon: 'log-out',
    }));
    if (ok) await this.auth.logout();
  }


  /** Scans that arrive while one of this page's dialogs is open wait for it to close (the latest one is kept). */
  private async withDialog<T>(open: () => Promise<T>): Promise<T> {
    this.dialogsOpen.update((n) => n + 1);
    try {
      return await open();
    } finally {
      this.dialogsOpen.update((n) => n - 1);
    }
  }

  /* ------------------------------------------------------------------ «تحصيل» */

  protected collect() {
    this.state.collect();
  }

  /** Enter never submits money: only a tap (or Space on a focused button) collects. */
  protected noEnter(e: Event) {
    e.preventDefault();
  }

  /* ------------------------------------------------------------------ «الحضور» */

  protected readonly canCheckIn = canCheckIn;
  protected readonly switchTarget = switchTarget;

  protected checkIn(s: PosSession) {
    void this.state.checkIn(s.sessionId);
  }

  protected switchStatus(s: PosSession) {
    const to = switchTarget(s.status);
    if (to) void this.state.checkIn(s.sessionId, { switchTo: to });
  }

  /** «حصة مجموعة أخرى»: today's sessions the card does not list (cancelled ones left out). */
  protected toggleOther() {
    const c = this.card();
    if (!c) return;
    if (this.otherOpen()) {
      this.otherOpen.set(false);
      return;
    }
    this.otherOpen.set(true);
    this.otherLoading.set(true);
    const listed = new Set(c.sessions.map((s) => s.sessionId));
    this.attendanceApi.day(c.today).subscribe({
      next: (list) => {
        this.otherSessions.set(list.filter((s) => !listed.has(s.id) && s.state !== 'cancelled'));
        this.otherLoading.set(false);
      },
      error: (e) => {
        this.otherLoading.set(false);
        this.otherOpen.set(false);
        this.toast.error(e);
      },
    });
  }

  protected async checkInOther(s: SessionCard) {
    const res = await this.state.checkIn(s.id, { guest: true, groupName: s.groupName });
    if (res) {
      this.otherOpen.set(false);
      this.otherSessions.set(null);
    }
  }

  /* ------------------------------------------------------------------ «التسميع والواجب» */

  protected markKey(s: PosSession, f: MarkField): string {
    return `${s.sessionId}:${f}`;
  }

  /** what a score box shows: what the user typed, else the stored score */
  protected markText(s: PosSession, f: MarkField): string {
    const draft = this.marksDraft()[this.markKey(s, f)];
    if (draft !== undefined) return draft;
    const v = f === 'recitation' ? s.recitationScore : s.homeworkScore;
    return v === null ? '' : formatScore(v);
  }

  protected markMax(c: PosStudentCard, s: PosSession, f: MarkField): number {
    const own = f === 'recitation' ? s.recitationMax : s.homeworkMax;
    const score = f === 'recitation' ? s.recitationScore : s.homeworkScore;
    return score !== null && own !== null ? own : c.marks[f].max;
  }

  protected setMark(s: PosSession, f: MarkField, text: string) {
    this.marksDraft.update((d) => ({ ...d, [this.markKey(s, f)]: text }));
  }

  /** a typed score that is not a number from 0 to the maximum (the box turns red; nothing is sent) */
  protected markInvalid(c: PosStudentCard, s: PosSession, f: MarkField): boolean {
    const draft = this.marksDraft()[this.markKey(s, f)];
    if (draft === undefined || draft.trim() === '') return false;
    const v = parseNumberText(draft).value;
    return v === null || v < 0 || v > this.markMax(c, s, f);
  }

  protected marksChanged(c: PosStudentCard, s: PosSession): boolean {
    return this.marksBody(c, s) !== null;
  }

  private marksBody(c: PosStudentCard, s: PosSession): StudentSessionMarksRequest | null {
    const body: StudentSessionMarksRequest = {};
    for (const f of MARK_FIELDS) {
      if (!c.marks[f].enabled) continue;
      const draft = this.marksDraft()[this.markKey(s, f)];
      if (draft === undefined) continue;
      if (this.markInvalid(c, s, f)) return null;
      const value = draft.trim() === '' ? null : parseNumberText(draft).value;
      const stored = f === 'recitation' ? s.recitationScore : s.homeworkScore;
      if (value !== stored) body[f] = value;
    }
    return Object.keys(body).length ? body : null;
  }

  /** After a save the focus leaves the box: the next scan is the page's, never typed into it. */
  private releaseFocus() {
    const el = this.doc.activeElement as HTMLElement | null;
    if (el && el !== this.doc.body && this.host.nativeElement.contains(el)) el.blur();
  }

  protected async saveMarks(c: PosStudentCard, s: PosSession) {
    const body = this.marksBody(c, s);
    if (!body) return;
    this.releaseFocus();
    const ok = await this.state.saveMarks(s, body);
    if (ok) {
      this.marksDraft.update((d) => {
        const next = { ...d };
        for (const f of MARK_FIELDS) delete next[this.markKey(s, f)];
        return next;
      });
    }
  }

  protected markRejected(s: PosSession, f: MarkField): string | null {
    const code = this.state.marksRejected().get(this.markKey(s, f));
    return code ? this.i18n.t(`pos.msg.marksRejected.${code}`) : null;
  }

  /* ------------------------------------------------------------------ «الاختبارات» */

  protected examValue(e: PosExam): ExamDraft {
    return this.examDraft()[e.examId] ?? { score: e.score === null ? '' : formatScore(e.score), absent: e.absent, note: e.note ?? '', noteTouched: false };
  }

  protected editExam(e: PosExam, patch: Partial<ExamDraft>) {
    this.examDraft.update((d) => ({ ...d, [e.examId]: { ...this.examValue(e), ...patch } }));
  }

  protected examInvalid(e: PosExam): boolean {
    const v = this.examValue(e);
    if (v.absent || v.score.trim() === '') return false;
    const n = parseNumberText(v.score).value;
    return n === null || n < 0 || n > e.maxScore;
  }

  protected examChanged(e: PosExam): boolean {
    return !!this.examDraft()[e.examId] && !this.examInvalid(e);
  }

  protected async saveExam(e: PosExam) {
    if (!this.examChanged(e)) return;
    const v = this.examValue(e);
    this.releaseFocus();
    const score = v.absent || v.score.trim() === '' ? null : parseNumberText(v.score).value;
    const ok = await this.state.saveExam(e, { score, absent: v.absent, ...(v.noteTouched ? { note: v.note.trim() || null } : {}) });
    if (ok) {
      this.examDraft.update((d) => {
        const next = { ...d };
        delete next[e.examId];
        return next;
      });
    }
  }

  /* ------------------------------------------------------------------ labels */

  protected statusLabel(status: string | null): string {
    const o = EFFECTIVE_ATTENDANCE_STATUS.find((x) => x.value === status);
    return o ? this.i18n.l(o.label) : '';
  }

  protected methodLabel(m: SelectionOption): string {
    return this.i18n.l(m.label);
  }

  /** a keypad digit in the user's numerals */
  protected keyLabel(d: string): string {
    return this.i18n.numerals() === 'arab' ? toArabicDigits(d) : d;
  }

  protected scoreText(n: number | null): string {
    return n === null ? '' : formatScore(n);
  }

  /** The line under the scan bar, translated (an API error through Toast.message). */
  protected messageText(m: PosMessage): string {
    if (m.error) return this.toast.message(m.error);
    const p: Record<string, unknown> = { ...m.params };
    if (typeof p['status'] === 'string') p['status'] = this.statusLabel(p['status']);
    if (typeof p['max'] === 'number') p['max'] = formatScore(p['max']);
    return this.i18n.t(`pos.msg.${m.key}`, p);
  }
}
