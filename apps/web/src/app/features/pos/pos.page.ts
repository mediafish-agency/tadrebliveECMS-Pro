import {
  ChangeDetectionStrategy, Component, DOCUMENT, DestroyRef, ElementRef, Injector, computed, effect, inject, signal, untracked, viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { firstValueFrom, map } from 'rxjs';
import { BreakpointObserver } from '@angular/cdk/layout';
import { Router } from '@angular/router';
import { TuiKeypad } from '@taiga-ui/addon-mobile';
import { TuiButton, TuiHint, TuiIcon, TuiInput, TuiLabel, TuiLoader, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import {
  EFFECTIVE_ATTENDANCE_STATUS, MARK_FIELDS, STAFF_PAYMENT_METHODS, TID, canApproveExpense, canCollectAtPos, canCreateExpense, canCreateIncome, canSellBooks,
  canSellPaidBooks, canTransferCash, canUseCashPanel, canUseShift, classifyScan, formatScore, isTeacherLimited, normalizeBarcode, toArabicDigits, userCan,
  type CashDocKind, type CheckoutResponse, type CurrentShift, type MarkField, type PosBookItem, type PosExam, type PosSession, type PosStudentCard,
  type SelectionOption, type SessionCard, type ShiftDto, type ShiftReport, type StudentSessionMarksRequest,
} from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';
import { AppContext } from '../../core/context/app-context';
import { ConfirmService } from '../../core/feedback/confirm.dialog';
import { Toast } from '../../core/feedback/toast.service';
import { I18N_PIPES, MoneyPipe, ltrNumber } from '../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { PageTitle } from '../../core/layout/page-title.service';
import { TourService } from '../../core/tour/tour.service';
import { EcmsDialogs } from '../../core/ui/dialogs';
import { parseNumberText } from '../../shared/forms/number-text';
import { cameraScanAvailable, cameraScanClosed, coarsePointer, scanWithCamera } from '../../shared/camera-scan/camera-scan';
import { AttendanceApi } from '@ecms/client/attendance/attendance-api';
import { openGuestDialog } from '../attendance/guest.dialog';
import { ExamsApi } from '../marks/exams-api';
import { BillingApi, newIdempotencyKey } from '../payments/billing-api';
import { ReceiptDocument } from '../payments/receipt-document';
import { InventoryApi } from '../inventory/inventory-api';
import { BookSlipDocument } from '../inventory/slip/book-slip-document';
import { BooksState, type BooksMessage } from '@ecms/client/pos/books.state';
import { CashApi } from './cash-api';
import { CashPanelDialog, type CashPanelData } from './cash-panel.dialog';
import { CashVoucherDocument } from './cash-voucher';
import { ShiftCloseDialog, type ShiftCloseData } from './shift-close.dialog';
import { ShiftOpenDialog, type ShiftOpenData } from './shift-open.dialog';
import { ShiftSlip } from './shift-report';
import { PosShiftChip } from './shift-chip';
import { Beeper } from '@ecms/client/pos/beep';
import { CashierSlip } from './cashier-slip';
import { PosBooks } from './pos-books';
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

export type PosTab = 'collect' | 'books' | 'attendance' | 'marks' | 'exams';
const TAB_ICON: Record<PosTab, string> = {
  collect: '@tui.banknote', books: '@tui.book-marked', attendance: '@tui.clipboard-check', marks: '@tui.notebook-pen', exams: '@tui.file-pen-line',
};
const KEYPAD_DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;
const QUICK_AMOUNTS = [50, 100, 200, 500] as const;
const AMOUNT_KEY = /^([0-9٠-٩.٫,]|Backspace|Delete|Escape)$/;
/** the app's phone width (styles/_taiga.scss, notification-bell.ts) */
const PHONE_QUERY = '(max-width: 599.98px)';

interface ExamDraft {
  score: string;
  absent: boolean;
  note: string;
  noteTouched: boolean;
}

/**
 * /pos — «شاشة الاستقبال», the front desk's touch screen (full screen, outside the shell). A scan anywhere on the page
 * (ScanRouter), the scan bar, «مسح بالكاميرا» (the device's camera: shared/camera-scan) or «بحث بالاسم» opens the
 * student's card; then the big tabs, each shown only with its permission: «تحصيل» (keypad, quick amounts, methods,
 * the red «تحصيل وطباعة» — the receipt prints silently on a --kiosk-printing browser), «الحضور» (today's sessions: check-in, present ↔ late, another group's session as a
 * guest), «التسميع والواجب», «الاختبارات», «الكتب» (inventory.ts: free copies, the student's items, ready pre-orders, the
 * basket — BooksState). A book's barcode (classifyScan) adds the item to the «الكتب» basket of the student on screen;
 * without a card it asks for the card first, or offers «بيع سريع» (a walk-in sale, the header button). The header: the
 * user, the clock, «ملخص اليوم», «بيع سريع», this desk's settings, full screen, «الرجوع إلى النظام» and sign out. The
 * logic lives in PosState and BooksState (unit-tested); printing in PosPrinter.
 */
@Component({
  selector: 'ecms-pos',
  imports: [
    TuiButton, TuiButtonLoading, TuiHint, TuiIcon, TuiInput, TuiKeypad, TuiLabel, TuiLoader, TuiTextfield, TranslocoDirective,
    ReceiptDocument, CashierSlip, BookSlipDocument, CashVoucherDocument, ShiftSlip, PosShiftChip, PosStudent, PosCandidates, PosBooks, ...I18N_PIPES,
  ],
  // the receipt needs the payments texts before a silent print (the book slip the inventory ones); the guest dialog's
  // title is an attendance text
  providers: [provideTranslocoScope('pos', 'payments', 'attendance', 'inventory'), PosPrinter],
  templateUrl: './pos.page.html',
  styleUrls: ['./pos.page.scss', './pos.page.narrow.scss'],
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
  private readonly inventory = inject(InventoryApi);
  private readonly cashApi = inject(CashApi);
  protected readonly printer = inject(PosPrinter);
  private readonly money = new MoneyPipe();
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
    unknownCode: (q) => this.unknownAsItem(q),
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
  /** «الكتب»: book:sell (never teacher-limited); paid lines and «بيع سريع» also payment:collect */
  readonly canBooks = computed(() => canSellBooks(this.user()));
  readonly canQuickSale = computed(() => canSellPaidBooks(this.user()));
  /** «وردية الصندوق» (cash:shift) and «إيرادات ومصروفات أخرى» (any of its documents); never teacher-limited */
  readonly canShift = computed(() => canUseShift(this.user()));
  readonly canCash = computed(() => canUseCashPanel(this.user()));

  /* ---------- «وردية الصندوق» (docs/ACCOUNTING.md §5) ---------- */
  /** the user's open shift (or today's last one) and the drawers; null until loaded / without cash:shift */
  readonly shiftNow = signal<CurrentShift | null>(null);
  /** the open shift, if any */
  readonly openShift = computed<ShiftDto | null>(() => {
    const s = this.shiftNow()?.shift;
    return s && s.state === 'open' ? s : null;
  });
  /**
   * Accounting has started in the center (the go-live step, docs/ACCOUNTING.md §10): null until known. Before, the shift and
   * «إيرادات ومصروفات أخرى» are hidden behind a notice (the API answers 422 acc_not_live); receipts work without a shift.
   */
  readonly accLive = signal<boolean | null>(null);
  readonly showShift = computed(() => this.canShift() && this.accLive() === true);
  readonly showCash = computed(() => this.canCash() && this.accLive() === true);
  readonly accNotLive = computed(() => (this.canShift() || this.canCash()) && this.accLive() === false);
  /** the center requires a shift for cash and the user has none open: the banner */
  readonly shiftRequired = computed(() => this.accLive() === true && !!this.shiftNow()?.requireShift && !this.openShift() && (this.canCollect() || this.canQuickSale()));
  /** «ملخص اليوم» is the shift report while the user has a shift today */
  readonly shiftToday = computed(() => this.shiftNow()?.shift ?? null);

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
    if (this.canBooks()) out.push('books');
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
    // what staff record (D4: never a system method such as carrier_cod)
    const list = enabled?.length ? STAFF_PAYMENT_METHODS.filter((m) => enabled.includes(m.value)) : STAFF_PAYMENT_METHODS;
    return list.length ? list : STAFF_PAYMENT_METHODS;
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

  /* ---------- «الكتب» and «بيع سريع» ---------- */
  /** the basket of the student on screen */
  protected readonly books = this.newBooks(false);
  /** «بيع سريع»: a walk-in basket in place of the card (null = closed) */
  readonly walkIn = signal<BooksState | null>(null);
  /** a book scanned with no card on screen: «امسح بطاقة الطالب أولًا» (+ the «بيع سريع» offer) */
  readonly itemHint = signal<PosBookItem | null>(null);
  /** the books message under the scan bar (the «الكتب» tab's, or «بيع سريع»'s) */
  readonly booksMessage = computed<BooksMessage | null>(() => this.walkIn()?.message() ?? (this.activeTab() === 'books' && this.card() ? this.books.message() : null));

  /* ---------- «التسميع والواجب» / «الاختبارات» drafts (what the user typed, not saved yet) ---------- */
  readonly marksDraft = signal<Readonly<Record<string, string>>>({});
  readonly examDraft = signal<Readonly<Record<number, ExamDraft>>>({});
  protected readonly markFields = MARK_FIELDS;

  private readonly scanBox = viewChild<ElementRef<HTMLInputElement>>('scanBox');
  private readonly cameraBtn = viewChild<ElementRef<HTMLButtonElement>>('cameraBtn');
  /** «مسح بالكاميرا»: shown where the browser can be asked for a camera (a phone, a tablet, a laptop's webcam) */
  protected readonly cameraOk = cameraScanAvailable(this.doc.defaultView);
  private cameraOpen = false;
  /** a phone: the scan box says less (its full placeholder is ~400px wide at any font that reads well) */
  protected readonly phone = toSignal(inject(BreakpointObserver).observe(PHONE_QUERY).pipe(map((s) => s.matches)), {
    initialValue: !!this.doc.defaultView?.matchMedia?.(PHONE_QUERY).matches,
  });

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
        if (q) this.routeScan(q);
      });
    });

    // «الكتب» follows the student on screen (another student: an empty basket)
    let booksFor: number | null = null;
    effect(() => {
      const id = this.canBooks() ? (this.card()?.student.id ?? null) : null;
      untracked(() => {
        if (id === booksFor) return;
        booksFor = id;
        this.books.openStudent(id);
        if (id) this.itemHint.set(null);
      });
    });

    // the shift's cash follows every collection (and the first load)
    effect(() => {
      this.state.collected();
      untracked(() => this.refreshShift());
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
      this.books.dispose();
      this.walkIn()?.dispose();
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
    this.routeScan(text);
  }

  /**
   * A scan: a book's barcode (classifyScan) goes to «بيع سريع» when it is open, else to the «الكتب» basket of the student on
   * screen (switching to that tab); with no card, an item asks for the card first (and offers «بيع سريع»). A barcode no
   * item has — and anything else — is the student lookup; a code no student has either is tried as a book label that is
   * not an EAN (unknownAsItem) before «غير موجود». While «بيع سريع» is open such a label is tried first (quickOther).
   */
  private routeScan(text: string) {
    const scan = classifyScan(text);
    const quick = this.walkIn();
    if (scan.kind === 'item' && this.canBooks()) {
      void this.scanItem(scan.code, text);
      return;
    }
    if (quick) {
      void this.quickOther(quick, text);
      return;
    }
    this.itemHint.set(null);
    this.state.lookup(text);
  }

  /**
   * «بيع سريع» is open and the scan is not an EAN: a book's own label (Code 128) joins its basket; anything else is a
   * student's card — it closes «بيع سريع» when nothing is in its basket, else says so.
   */
  private async quickOther(quick: BooksState, text: string) {
    const label = normalizeBarcode(text);
    if (label.ok && label.type === 'other' && (await quick.scan(label.code))) return;
    if (this.walkIn() !== quick) return; // closed meanwhile
    if (quick.lines().length && !quick.done()) {
      quick.message.set({ kind: 'warn', key: 'quickOpen' });
      this.beeper.play('warn');
      return;
    }
    this.closeQuick();
    this.itemHint.set(null);
    this.state.lookup(text);
  }

  /**
   * A code no student has (PosState's lookup, before «غير موجود»): a book whose label is not an EAN — Code 128, which the
   * scan router sends to the student lookup. Routed like an item scan: the «الكتب» basket of the student on screen, or
   * with no card the «امسح بطاقة الطالب أولًا» hint. True when it was a book.
   */
  private async unknownAsItem(raw: string): Promise<boolean> {
    const label = normalizeBarcode(raw);
    // an EAN was already tried as an item (scanItem) before the lookup
    if (!this.canBooks() || !label.ok || label.type !== 'other') return false;
    if (this.card()) {
      if (!(await this.books.scan(label.code))) return false;
      this.tab.set('books');
      return true;
    }
    let item: PosBookItem | undefined;
    try {
      item = (await firstValueFrom(this.inventory.catalog({ barcode: label.code })))[0];
    } catch {
      item = undefined;
    }
    if (!item) return false;
    this.state.clear('manual');
    this.itemHint.set(item);
    this.beeper.play('warn');
    return true;
  }

  private async scanItem(code: string, raw: string) {
    const quick = this.walkIn();
    if (quick) {
      if (!(await quick.scan(code))) {
        quick.message.set({ kind: 'bad', key: 'itemNotFound', params: { code } });
        this.beeper.play('error');
      }
      return;
    }
    if (this.card()) {
      if (await this.books.scan(code)) {
        this.tab.set('books');
        return;
      }
      this.state.lookup(raw);
      return;
    }
    let item: PosBookItem | undefined;
    try {
      item = (await firstValueFrom(this.inventory.catalog({ barcode: code })))[0];
    } catch {
      item = undefined;
    }
    if (!item) {
      this.state.lookup(raw);
      return;
    }
    this.state.clear('manual');
    this.itemHint.set(item);
    this.beeper.play('warn');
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

  /**
   * «مسح بالكاميرا» (the scan bar's camera button, and the «الكتب» tab's): the camera scanner (a lazy chunk) in a full-screen
   * dialog; scans from the USB scanner wait for it like for any dialog. A read goes exactly where a scanner's would
   * (onScan: the student card, a code, a phone, a book's barcode), and the focus leaves the boxes as after a scan. Cancelled:
   * the focus back in the scan box — on a touch screen on the camera button instead (no on-screen keyboard over the page).
   */
  protected async scanCamera(): Promise<void> {
    if (!this.cameraOk || this.cameraOpen) return;
    this.cameraOpen = true;
    this.state.activity();
    let text: string | null = null;
    try {
      text = await this.withDialog(() => scanWithCamera(this.dialogs, {
        label: this.i18n.t('pos.camera.title'), injector: this.injector, destroyRef: this.destroyRef,
      }));
    } catch {
      // the scanner's chunk did not load (offline, a new version deployed): the page carries on
      this.toast.error({ message: this.i18n.t('pos.camera.failedToOpen') });
    } finally {
      this.cameraOpen = false;
    }
    if (text) this.onScan(text);
    // the dialog's focus trap hands the focus back to the camera button once the scanner has left the page
    await cameraScanClosed(this.doc);
    const active = this.doc.activeElement as HTMLElement | null;
    const onCamera = !active || active === this.doc.body || !!active.closest(`[data-testid="${TID.pos.camera}"], [data-testid="${TID.pos.books.camera}"]`);
    if (!onCamera) return; // the user has moved on meanwhile
    if (text) {
      active?.blur?.();
      return;
    }
    const target = coarsePointer(this.doc.defaultView) ? this.cameraBtn()?.nativeElement : this.scanBox()?.nativeElement;
    target?.focus();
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
    this.itemHint.set(null);
  }

  private afterClear() {
    const box = this.scanBox()?.nativeElement;
    if (box) box.value = '';
    // nothing keeps the focus: the next scan is caught by the page
    (this.doc.activeElement as HTMLElement | null)?.blur?.();
  }

  /* ------------------------------------------------------------------ header actions */

  async openSummary() {
    const shift = this.shiftToday();
    if (!this.canSummary() && !shift) return;
    const data: SummaryDialogData = {
      load: () => this.posApi.summary(),
      print: (s) => this.printer.slip(s, this.centerName(), this.center()?.receiptPaper ?? null),
      shift: shift ? { load: () => this.cashApi.shiftReport(shift.id), print: (r) => this.printShift(r) } : null,
    };
    await this.withDialog(() => this.dialogs.open<void, SummaryDialogData>(SummaryDialog, {
      data, label: this.i18n.t(shift ? 'pos.shiftReport.title' : 'pos.summary.title'), size: 'l', injector: this.injector, destroyRef: this.destroyRef,
    }));
  }

  /* ------------------------------------------------------------------ «وردية الصندوق» / «إيرادات ومصروفات أخرى» */

  /** The user's shift now (after every money operation); quiet when it fails (the header keeps the last state). */
  refreshShift(): void {
    if (!this.canShift()) {
      // the panel without a shift right: whether accounting has started, once
      if (this.canCash() && this.accLive() === null) this.cashApi.options().subscribe({ next: (o) => this.accLive.set(o.live), error: () => undefined });
      return;
    }
    this.cashApi.currentShift().subscribe({
      next: (s) => {
        this.shiftNow.set(s);
        this.accLive.set(s.live);
      },
      error: () => undefined,
    });
  }

  /** The header chip: «فتح وردية» without an open shift, else «إغلاق الوردية». */
  async shiftAction() {
    if (!this.showShift()) return;
    if (this.openShift()) await this.closeShift();
    else await this.startShift();
  }

  async startShift() {
    let current = this.shiftNow();
    try {
      current = await firstValueFrom(this.cashApi.currentShift());
      this.shiftNow.set(current);
    } catch (e) {
      if (!current) {
        this.toast.error(e);
        return;
      }
    }
    if (!current || current.shift?.state === 'open') return;
    const data: ShiftOpenData = { current };
    const shift = await this.withDialog(() => this.dialogs.open<ShiftDto, ShiftOpenData>(ShiftOpenDialog, {
      data, label: this.i18n.t('pos.shift.openTitle'), size: 'm', injector: this.injector, destroyRef: this.destroyRef,
    }));
    if (shift) this.refreshShift();
  }

  async closeShift() {
    const shift = this.openShift();
    if (!shift) return;
    const report = await this.withDialog(() => this.dialogs.open<ShiftReport, ShiftCloseData>(ShiftCloseDialog, {
      data: { shift }, label: this.i18n.t('pos.shift.closeTitle'), size: 'm', injector: this.injector, destroyRef: this.destroyRef,
    }));
    if (!report) return;
    this.printShift(report);
    this.refreshShift();
  }

  private printShift(r: ShiftReport) {
    this.printer.shift(r, this.centerName(), this.center()?.receiptPaper ?? null);
  }

  /** «إيرادات ومصروفات أخرى»: the panel (its categories and treasuries first). */
  async openCash() {
    if (!this.showCash()) return;
    let options;
    try {
      options = await firstValueFrom(this.cashApi.options());
    } catch (e) {
      this.toast.error(e);
      return;
    }
    const u = this.user();
    const data: CashPanelData = {
      options, shift: this.openShift(),
      can: { income: canCreateIncome(u), expense: canCreateExpense(u), shift: this.canShift(), approve: canApproveExpense(u), transfer: canTransferCash(u) },
      print: (kind: CashDocKind, id: number) => this.printer.voucher(kind, id),
      autoPrint: this.terminal().autoPrint,
      onRecorded: () => this.refreshShift(),
    };
    await this.withDialog(() => this.dialogs.open<void, CashPanelData>(CashPanelDialog, {
      data, label: this.i18n.t('pos.cash.title'), size: 'l', injector: this.injector, destroyRef: this.destroyRef,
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

  /* ------------------------------------------------------------------ «الكتب» / «بيع سريع» */

  private newBooks(walkIn: boolean): BooksState {
    return new BooksState({
      api: {
        posStudent: (id) => this.inventory.posStudent(id),
        catalog: (q) => this.inventory.catalog(q),
        checkout: (body, key) => this.inventory.checkout(body, key),
        deliver: (id, body, key) => this.inventory.deliver(id, body, key),
      },
      newKey: newIdempotencyKey,
      canCollect: () => this.canQuickSale(),
      print: (r, reprint) => {
        // a sale took cash (a walk-in, or a student's paid lines): the shift's cash changed
        if (!reprint) this.refreshShift();
        this.printSale(r, reprint);
      },
      // a paid sale changed the student's dues and last receipt
      onSold: () => void this.state.reloadCard(),
      beep: (kind) => this.beeper.play(kind),
    }, { walkIn });
  }

  /**
   * The paper of a sale (auto print, or «إعادة الطباعة»): the student's receipt for the paid lines and the hand-over slip
   * for the free copies; a walk-in sale its «إيصال بيع».
   */
  private printSale(r: CheckoutResponse, reprint: boolean) {
    if (!reprint && !this.terminal().autoPrint) return;
    if (r.paymentId) this.printer.receipt(r.paymentId);
    if (r.cashSaleId || r.handedOver > 0 || (!r.paymentId && r.total === 0)) this.printer.bookSlip(r.orderId);
  }

  /** «بيع سريع»: a walk-in basket in place of the card (nothing of the student stays on screen). */
  openQuick(item?: PosBookItem) {
    if (!this.canQuickSale() || this.state.paymentPending()) return;
    this.state.clear('manual');
    this.itemHint.set(null);
    let q = this.walkIn();
    if (!q) {
      q = this.newBooks(true);
      this.walkIn.set(q);
    }
    if (item) q.addItem(item);
  }

  closeQuick() {
    const q = this.walkIn();
    if (!q || q.pending()) return;
    q.dispose();
    this.walkIn.set(null);
    (this.doc.activeElement as HTMLElement | null)?.blur?.();
  }

  /** The books message under the scan bar, translated (an API error through Toast.message). */
  protected booksMessageText(m: BooksMessage): string {
    if (m.error) return this.toast.message(m.error);
    const p: Record<string, unknown> = { ...m.params };
    if (typeof p['total'] === 'number') p['total'] = this.money.transform(p['total']);
    return this.i18n.t(`pos.books.msg.${m.key}`, p);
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
