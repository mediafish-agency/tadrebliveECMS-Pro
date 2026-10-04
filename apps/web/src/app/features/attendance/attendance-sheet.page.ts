import {
  ChangeDetectionStrategy, Component, ElementRef, Injector, afterNextRender, computed, effect, inject, input, signal, viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { TuiButton, TuiHint, TuiIcon, TuiLoader } from '@taiga-ui/core';
import { TuiSkeleton } from '@taiga-ui/kit';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import {
  ATTENDANCE_STATUS, REMINDER_MESSAGE_MAX, TID, type AttendanceSheetRow, type AttendanceStatus, type GuestCheckResponse,
} from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';
import { AppContext } from '../../core/context/app-context';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { I18nService } from '../../core/i18n/i18n.service';
import { Toast } from '../../core/feedback/toast.service';
import { EcmsDialogs } from '../../core/ui/dialogs';
import { EmptyState } from '../../shared/ui/empty-state';
import { BillingApi } from '../payments/billing-api';
import { ReminderAccess, RemindersApi } from '../reminders/reminders-api';
import { sheetReminderItems, type ReminderItem } from '../reminders/reminders.model';
import { AttendanceApi } from './attendance-api';
import { apiErrorCode, httpStatus } from './attendance-sheet.state';
import { AttendanceSheetStore, STATUS_ORDER } from './attendance-sheet.store';
import { openGuestDialog } from './guest.dialog';

const STATUS_KEY_CODES: Record<string, AttendanceStatus> = {
  Digit1: 'present', Numpad1: 'present', Digit2: 'late', Numpad2: 'late',
  Digit3: 'excused', Numpad3: 'excused', Digit4: 'absent', Numpad4: 'absent',
};
const STATUS_ICON: Record<AttendanceStatus, string> = { present: 'check_circle', late: 'schedule', excused: 'assignment_late', absent: 'cancel' };

interface ScanFeedback { kind: 'ok' | 'warn' | 'bad'; text: string }

/**
 * /attendance/:sessionId — كشف الحضور. Always-focused scan box, big segmented buttons per student (keys 1-4),
 * bulk actions, 1 s debounced batched autosave with a sticky status bar, WhatsApp link for absentees.
 * A student who is not on the sheet (scan miss, or «طالب من مجموعة تانية») goes through the guest check and its
 * confirmation dialog, then joins the sheet as a guest (a free make-up visit).
 */
@Component({
  selector: 'ecms-attendance-sheet',
  imports: [
    RouterLink, TuiButton, TuiHint, TuiIcon, TuiLoader, TuiSkeleton, TranslocoDirective, EmptyState, ...I18N_PIPES,
  ],
  providers: [provideTranslocoScope('attendance', 'reminders'), AttendanceSheetStore],
  templateUrl: './attendance-sheet.page.html',
  styleUrl: './attendance-sheet.page.scss',
  host: { class: 'ecms-canvas', '(window:beforeunload)': 'onBeforeUnload($event)' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AttendanceSheetPage {
  protected store = inject(AttendanceSheetStore);
  private auth = inject(AuthService);
  private i18n = inject(I18nService);
  private billing = inject(BillingApi);
  private reminders = inject(RemindersApi);
  private reminderAccess = inject(ReminderAccess);
  private toast = inject(Toast);
  private app = inject(AppContext);
  private api = inject(AttendanceApi);
  private dialogs = inject(EcmsDialogs);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private injector = inject(Injector);
  protected readonly TID = TID;
  protected readonly statuses = STATUS_ORDER;
  protected readonly statusIcon = STATUS_ICON;

  /** route param */
  readonly sessionId = input.required<string>();

  private readonly scanInput = viewChild<ElementRef<HTMLInputElement>>('scan');
  readonly feedback = signal<ScanFeedback | null>(null);
  readonly flashId = signal<number | null>(null);
  /** may record attendance at all (permission) */
  readonly mayMark = computed(() => this.auth.can('attendance:mark'));
  /** marking is open: permission, and the session is not cancelled (the server refuses marks on a cancelled session) */
  readonly canMark = computed(() => this.mayMark() && !this.store.locked());
  readonly session = computed(() => this.store.sheet()?.session ?? null);
  /** share of the roster already marked (header progress) */
  readonly markedPct = computed(() => {
    const n = this.store.rows().length;
    return n ? Math.round(((n - this.store.counts().unmarked) / n) * 100) : 0;
  });
  private readonly center = toSignal(this.billing.centerSettings(), { initialValue: null });
  private feedbackTimer: ReturnType<typeof setTimeout> | null = null;
  /** a guest check or the guest dialog is open: one at a time */
  readonly guestBusy = signal(false);
  /** the guest tag tooltip of each guest added on this sheet: its warnings */
  readonly guestHints = computed(() => {
    const out = new Map<number, string>();
    for (const [id, codes] of this.store.guestWarnings()) {
      if (codes.length) out.set(id, codes.map((c) => this.i18n.t(`attendance.guest.w.${c}.title`)).join(' • '));
    }
    return out;
  });
  /** «، » / «, » between the group names of the parallel-sessions notice */
  readonly listSep = computed(() => (this.i18n.lang() === 'ar' ? '، ' : ', '));

  constructor() {
    effect(() => {
      const id = Number(this.sessionId());
      if (Number.isFinite(id) && id > 0) this.store.load(id);
    });
    afterNextRender(() => this.focusScan());
    // focus the scan box as soon as the sheet is rendered
    effect(() => {
      if (this.store.sheet()) queueMicrotask(() => this.focusScan());
    });
  }

  /** «أحمد محمد» → «أم» (avatar initials) */
  protected initials(name: string): string {
    const words = name.trim().split(/\s+/).filter(Boolean);
    return words.slice(0, 2).map((w) => w.charAt(0)).join('');
  }

  protected label(status: AttendanceStatus): string {
    const o = ATTENDANCE_STATUS.find((s) => s.value === status);
    return o ? this.i18n.l(o.label) : status;
  }

  protected onScan(input: HTMLInputElement) {
    const code = input.value;
    input.value = '';
    if (!code.trim()) return;
    if (!this.mayMark()) return this.say('bad', this.i18n.t('attendance.sheet.noPerm'));
    if (this.store.locked()) return this.say('bad', this.i18n.t('attendance.sheet.cancelled'));
    const r = this.store.scan(code);
    if (!r) return this.scanGuest(code.trim());
    const params = { name: r.row.name, status: this.label(r.status) };
    if (r.repeated) this.say('warn', this.i18n.t('attendance.sheet.scanRepeated', params));
    else this.say(r.status === 'late' ? 'warn' : 'ok', this.i18n.t('attendance.sheet.scanOk', params));
    this.highlight(r.row.studentId);
  }

  /** A code that is not on the sheet: maybe another group's student → guest check → confirmation dialog. */
  private scanGuest(code: string) {
    const sessionId = this.store.sessionId();
    if (!sessionId) return;
    if (this.guestBusy()) return this.say('warn', this.i18n.t('attendance.guest.busy'));
    this.guestBusy.set(true);
    this.api.guestCheck(sessionId, { code }).subscribe({
      next: async (check) => {
        try {
          if (this.store.sessionId() !== sessionId) return;
          if (check.memberState === 'member') return this.applyGuest(check);
          const confirmed = await openGuestDialog(this.dialogs, this.i18n.t('attendance.guest.title'), {
            sessionId, check, onSheet: this.onSheet(),
          });
          if (confirmed && this.store.sessionId() === sessionId) this.applyGuest(confirmed);
        } finally {
          this.guestBusy.set(false);
          this.focusScan();
        }
      },
      error: (e) => {
        this.guestBusy.set(false);
        const unknown = (httpStatus(e) === 404 && apiErrorCode(e) === 'student_not_found') || httpStatus(e) === 422;
        this.say('bad', unknown ? this.i18n.t('attendance.sheet.scanNotFound', { code }) : this.toast.message(e));
      },
    });
  }

  /** «طالب من مجموعة تانية»: pick a student, check, confirm. */
  protected async addGuest() {
    const sessionId = this.store.sessionId();
    if (!sessionId || !this.canMark() || this.guestBusy()) return;
    this.guestBusy.set(true);
    try {
      const confirmed = await openGuestDialog(this.dialogs, this.i18n.t('attendance.guest.title'), { sessionId, onSheet: this.onSheet() });
      if (confirmed && this.store.sessionId() === sessionId) this.applyGuest(confirmed);
    } finally {
      this.guestBusy.set(false);
      this.focusScan();
    }
  }

  /** A checked student joins the sheet (a guest, or a member the loaded sheet did not list) and is checked in like a scan. */
  private applyGuest(c: GuestCheckResponse) {
    if (!this.canMark()) return;
    const { student } = c;
    const row: AttendanceSheetRow = {
      studentId: student.id, code: student.code, name: student.name, nameAr: student.nameAr, phone: student.phone,
      guardianPhone: student.guardianPhone, guardianName: student.guardianName, whatsapp: student.whatsapp,
      enrollmentId: null, status: null, note: null, checkInAt: null, balanceDue: 0, guest: c.memberState !== 'member',
    };
    const r = this.store.addGuest(row, c.warnings);
    if (!r) return;
    const params = { name: r.row.name, status: this.label(r.status) };
    if (r.repeated) this.say('warn', this.i18n.t('attendance.sheet.scanRepeated', params));
    else if (row.guest) this.say('ok', this.i18n.t('attendance.guest.added', params));
    else this.say(r.status === 'late' ? 'warn' : 'ok', this.i18n.t('attendance.sheet.scanOk', params));
    this.highlight(r.row.studentId);
  }

  private onSheet(): ReadonlySet<number> {
    return new Set(this.store.rows().map((r) => r.studentId));
  }

  protected setStatus(row: AttendanceSheetRow, status: AttendanceStatus, e?: MouseEvent) {
    if (!this.canMark()) return;
    this.store.mark(row.studentId, status);
    // pointer clicks give focus back to the scanner; keyboard users keep their place
    if (e && e.detail > 0) this.focusScan();
  }

  protected onRowKey(e: KeyboardEvent, row: AttendanceSheetRow, index: number) {
    const status = STATUS_KEY_CODES[e.code];
    if (status && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      this.setStatus(row, status);
      return;
    }
    if (e.code === 'ArrowDown' || e.code === 'ArrowUp') {
      e.preventDefault();
      this.focusRow(index + (e.code === 'ArrowDown' ? 1 : -1));
    }
  }

  protected allPresent(e: MouseEvent) {
    if (!this.canMark()) return;
    this.store.markAllPresent();
    if (e.detail > 0) this.focusScan();
  }
  protected restAbsent(e: MouseEvent) {
    if (!this.canMark()) return;
    this.store.markRestAbsent();
    if (e.detail > 0) this.focusScan();
  }

  /** students messaged on WhatsApp from this sheet (until it is reloaded) */
  readonly waSent = signal<ReadonlySet<number>>(new Set());

  /**
   * The WhatsApp absence reminder of every SAVED absent mark (not one only marked here: the API records reminders of
   * saved absences only), built exactly like /reminders (`sheetReminderItems` → `absenceItem`: the shared template
   * renderer, the Arabic name and 12h Arabic time whatever the UI language, the guardian's mobile first). Nothing on a
   * cancelled session. An item without a link (no mobile, text too long) shows the same hint as /reminders.
   */
  readonly waItems = computed<ReadonlyMap<number, ReminderItem>>(() => {
    const s = this.session();
    if (!s || this.store.locked()) return new Map();
    const c = this.center();
    const center = { template: c?.waAbsenceTemplate ?? null, name: c?.nameAr || this.app.tenant()?.nameAr || '' };
    return sheetReminderItems(this.store.rows(), this.store.savedAbsent(), s, center);
  });
  /** the blocked hint links to the student page (to add a mobile) / the WhatsApp templates (to shorten the text) */
  readonly canOpenStudent = computed(() => this.auth.can('student:read'));
  readonly canEditTemplates = computed(() => this.auth.can('settings:center'));
  protected readonly messageMax = REMINDER_MESSAGE_MAX;

  /**
   * The link opens WhatsApp by itself (click, keyboard or middle click); record the reminder when the user may send
   * reminders (the log needs `reminder:send`). A failed log keeps the row as messaged and says so.
   */
  protected logWhatsapp(item: ReminderItem, e?: MouseEvent) {
    if (e && e.type === 'auxclick' && e.button !== 1) return;
    if (!item.link || this.store.locked()) {
      e?.preventDefault();
      return;
    }
    this.waSent.update((set) => new Set(set).add(item.studentId));
    if (!item.phone || !this.reminderAccess.canSend()) return;
    this.reminders.log({ kind: 'absence', studentId: item.studentId, phone: item.phone, message: item.message, ref: item.ref }).subscribe({
      error: (err) => this.toast.error({ message: this.i18n.t('attendance.sheet.whatsappNotLogged', { reason: this.toast.message(err) }) }),
    });
  }

  protected onBeforeUnload(e: BeforeUnloadEvent) {
    if (this.store.dirtyCount() || this.store.saving()) {
      this.store.saveNow();
      e.preventDefault();
    }
  }

  focusScan() {
    this.scanInput()?.nativeElement.focus({ preventScroll: true });
  }

  private focusRow(index: number) {
    const rows = this.host.nativeElement.querySelectorAll<HTMLElement>('.row');
    rows.item(Math.max(0, Math.min(rows.length - 1, index)))?.focus();
  }

  private highlight(studentId: number) {
    this.flashId.set(studentId);
    const scroll = () => this.host.nativeElement.querySelector<HTMLElement>(`[data-testid="${TID.attendance.row(studentId)}"]`)
      ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    // a row added just now (guest) exists after the next render
    afterNextRender(scroll, { injector: this.injector });
    setTimeout(() => this.flashId() === studentId && this.flashId.set(null), 1600);
  }

  private say(kind: ScanFeedback['kind'], text: string) {
    this.feedback.set({ kind, text });
    if (this.feedbackTimer) clearTimeout(this.feedbackTimer);
    this.feedbackTimer = setTimeout(() => this.feedback.set(null), 4000);
  }
}
