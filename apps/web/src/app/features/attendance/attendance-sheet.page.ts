import {
  ChangeDetectionStrategy, Component, ElementRef, afterNextRender, computed, effect, inject, input, signal, viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { TuiButton, TuiHint, TuiIcon, TuiLoader } from '@taiga-ui/core';
import { TuiSkeleton } from '@taiga-ui/kit';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import {
  ATTENDANCE_STATUS, TID, absenceReminderVars, reminderPhone, reminderTemplate, renderTemplate, whatsappLink,
  type AttendanceSheetRow, type AttendanceStatus,
} from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { I18nService } from '../../core/i18n/i18n.service';
import { Toast } from '../../core/feedback/toast.service';
import { EmptyState } from '../../shared/ui/empty-state';
import { BillingApi } from '../payments/billing-api';
import { ReminderAccess, RemindersApi } from '../reminders/reminders-api';
import { AttendanceSheetStore, STATUS_ORDER } from './attendance-sheet.store';

const STATUS_KEY_CODES: Record<string, AttendanceStatus> = {
  Digit1: 'present', Numpad1: 'present', Digit2: 'late', Numpad2: 'late',
  Digit3: 'excused', Numpad3: 'excused', Digit4: 'absent', Numpad4: 'absent',
};
const STATUS_ICON: Record<AttendanceStatus, string> = { present: 'check_circle', late: 'schedule', excused: 'assignment_late', absent: 'cancel' };

interface ScanFeedback { kind: 'ok' | 'warn' | 'bad'; text: string }

/**
 * /attendance/:sessionId — كشف الحضور. Always-focused scan box, big segmented buttons per student (keys 1-4),
 * bulk actions, 1 s debounced batched autosave with a sticky status bar, WhatsApp link for absentees.
 */
@Component({
  selector: 'ecms-attendance-sheet',
  imports: [
    RouterLink, TuiButton, TuiHint, TuiIcon, TuiLoader, TuiSkeleton, TranslocoDirective, EmptyState, ...I18N_PIPES,
  ],
  providers: [provideTranslocoScope('attendance'), AttendanceSheetStore],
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
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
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
    if (!r) return this.say('bad', this.i18n.t('attendance.sheet.scanNotFound', { code: code.trim() }));
    const params = { name: r.row.name, status: this.label(r.status) };
    if (r.repeated) this.say('warn', this.i18n.t('attendance.sheet.scanRepeated', params));
    else this.say(r.status === 'late' ? 'warn' : 'ok', this.i18n.t('attendance.sheet.scanOk', params));
    this.highlight(r.row.studentId);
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

  /** The absence message (center template or the default) and its wa.me link, to the guardian or else the student. */
  protected whatsapp(row: AttendanceSheetRow): { phone: string; message: string; link: string } | null {
    const { phone } = reminderPhone(row.guardianPhone, row.phone, row.whatsapp);
    const s = this.session();
    if (!phone || !s) return null;
    const center = this.center();
    const message = renderTemplate(
      reminderTemplate('absence', center?.waAbsenceTemplate),
      absenceReminderVars({ studentName: row.name, guardianName: row.guardianName ?? null, groupName: s.groupName, date: s.date, startTime: s.startTime }, center?.nameAr ?? ''),
    );
    const link = whatsappLink(phone, message);
    return link ? { phone, message, link } : null;
  }

  /** The link opens WhatsApp by itself; record the reminder when the user may send reminders (the log needs `reminder:send`). */
  protected logWhatsapp(row: AttendanceSheetRow, wa: { phone: string; message: string }) {
    const s = this.session();
    this.waSent.update((set) => new Set(set).add(row.studentId));
    if (!s || !this.reminderAccess.canSend()) return;
    this.reminders.log({ kind: 'absence', studentId: row.studentId, phone: wa.phone, message: wa.message, ref: { sessionId: s.id, date: s.date } })
      .subscribe({ error: (e) => this.toast.error(e) });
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
    const el = this.host.nativeElement.querySelector<HTMLElement>(`[data-testid="${TID.attendance.row(studentId)}"]`);
    el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    setTimeout(() => this.flashId() === studentId && this.flashId.set(null), 1600);
  }

  private say(kind: ScanFeedback['kind'], text: string) {
    this.feedback.set({ kind, text });
    if (this.feedbackTimer) clearTimeout(this.feedbackTimer);
    this.feedbackTimer = setTimeout(() => this.feedback.set(null), 4000);
  }
}
