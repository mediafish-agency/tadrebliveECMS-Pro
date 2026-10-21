import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Injector, afterNextRender, computed, effect, inject, input, signal,
  untracked, viewChild, viewChildren,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { TuiButton, TuiHint, TuiIcon, TuiInput, TuiLabel, TuiLoader, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiSkeleton, TuiTooltip } from '@taiga-ui/kit';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import {
  EFFECTIVE_ATTENDANCE_STATUS, MARK_FIELDS, REMINDER_KINDS, REMINDER_MESSAGE_MAX, REMINDER_TEMPLATE_FIELD, TID, WA_TID, canLogReminder, formatScore,
  toLatinDigits,
  type AttendanceSheetRow, type AttendanceStatus, type GuestCheckResponse, type MarkField, type ReminderKind,
} from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';
import { AppContext } from '../../core/context/app-context';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { ConfirmService } from '../../core/feedback/confirm.dialog';
import { Toast } from '../../core/feedback/toast.service';
import { EcmsDialogs } from '../../core/ui/dialogs';
import { EmptyState } from '../../shared/ui/empty-state';
import { BillingApi } from '../payments/billing-api';
import { RemindersApi } from '../reminders/reminders-api';
import { isSent, queueStatus, sheetMessageItems, withSent, type ReminderItem, type SentMark } from '../reminders/reminders.model';
import { sheetLastWa } from '../whatsapp/wa-send.model';
import { WaSendService } from '../whatsapp/wa-send.service';
import { WaStatusChip } from '../whatsapp/wa-status-chip';
import { AttendanceApi } from '@ecms/client/attendance/attendance-api';
import { apiErrorCode, httpStatus, scanCodeForms, type DisplayStatus } from '@ecms/client/attendance/attendance-sheet.state';
import { AttendanceSheetStore, STATUS_ORDER } from './attendance-sheet.store';
import { openGuestDialog, type GuestDialogData } from './guest.dialog';
import { ScoreBox } from './score-box';

const STATUS_KEY_CODES: Record<string, AttendanceStatus> = {
  Digit1: 'present', Numpad1: 'present', Digit2: 'late', Numpad2: 'late',
  Digit3: 'excused', Numpad3: 'excused', Digit4: 'absent', Numpad4: 'absent',
};
const STATUS_ICON: Record<AttendanceStatus, string> = { present: 'circle-check', late: 'clock', excused: 'clipboard-pen', absent: 'circle-x' };
/** keystrokes closer than this are a scanner, not a person (see captureScan) */
const SCAN_KEY_GAP_MS = 60;

interface ScanFeedback { kind: 'ok' | 'warn' | 'bad'; text: string }

/** A keystroke typed into a text field: the row's shortcuts (1-4, arrows) leave it alone. */
const isTypingTarget = (t: EventTarget | null): boolean =>
  t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

/**
 * /attendance/:sessionId — كشف الحضور. Always-focused scan box, big segmented buttons per student (keys 1-4),
 * the session marks «تسميع» / «واجب» (score boxes, saved with the statuses), bulk actions, 1 s debounced batched
 * autosave with a sticky status bar, WhatsApp messages (absence, or the marks to the guardian and the student) with a
 * «إرسال للتالي» queue.
 * A student who is not on the sheet (scan miss, or «طالب من مجموعة أخرى») goes through the guest check and its
 * confirmation dialog, then joins the sheet as a guest (a free make-up visit).
 */
@Component({
  selector: 'ecms-attendance-sheet',
  imports: [
    ReactiveFormsModule, RouterLink, TuiButton, TuiButtonLoading, TuiHint, TuiIcon, TuiInput, TuiLabel, TuiLoader, TuiTextfield, TuiSkeleton,
    TuiTooltip, TranslocoDirective, EmptyState, ScoreBox, WaStatusChip, ...I18N_PIPES,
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
  /** Phase 5: a kind in `api` mode is sent through the center's WhatsApp Business number (the plain wa.me link otherwise) */
  protected readonly wa = inject(WaSendService);
  protected readonly WA_TID = WA_TID;
  private toast = inject(Toast);
  private confirm = inject(ConfirmService);
  private app = inject(AppContext);
  private api = inject(AttendanceApi);
  private dialogs = inject(EcmsDialogs);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private injector = inject(Injector);
  private destroyRef = inject(DestroyRef);
  private destroyed = false;
  protected readonly TID = TID;
  protected readonly statuses = STATUS_ORDER;
  protected readonly statusIcon = STATUS_ICON;
  protected readonly markFields = MARK_FIELDS;
  /** the score boxes shown (the center may switch either off) */
  readonly scoreFields = computed<readonly MarkField[]>(() => MARK_FIELDS.filter((f) => this.store.marksSettings()[f].enabled));
  private readonly scoreBoxes = viewChildren(ScoreBox);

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
  /** the guest being taken off the sheet on the server (its remove button waits) */
  readonly removingId = signal<number | null>(null);
  /** codes scanned while a guest check / dialog was busy: handled one by one once it is done */
  private readonly pendingScans: string[] = [];
  /** keystrokes of a scan typed while the guest dialog holds the focus (captureScan) */
  private keyBuffer = '';
  private lastKeyAt = 0;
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

  /* ---------- lesson number «رقم الحصة» (same number in equivalent groups = the same lesson) ---------- */
  protected readonly lessonNoCtrl = new FormControl('', { nonNullable: true });
  protected readonly lessonTopicCtrl = new FormControl('', { nonNullable: true });
  private readonly lessonNoText = toSignal(this.lessonNoCtrl.valueChanges, { initialValue: '' });
  private readonly lessonTopicText = toSignal(this.lessonTopicCtrl.valueChanges, { initialValue: '' });
  readonly lessonSaving = signal(false);
  /** the fields differ from the saved number / title (the save button shows) */
  readonly lessonChanged = computed(() => {
    const s = this.session();
    if (!s) return false;
    return this.lessonNoText().trim() !== (s.lessonNo === null ? '' : String(s.lessonNo)) || this.lessonTopicText().trim() !== (s.topic ?? '');
  });
  /** the covered-counter shows once the session has a number (or someone is covered) */
  readonly showCovered = computed(() => this.session()?.lessonNo != null || this.store.counts().covered > 0);

  constructor() {
    effect(() => {
      const id = Number(this.sessionId());
      if (Number.isFinite(id) && id > 0) this.store.load(id);
    });
    // the statuses of the messages this tab sent through the center's number (nothing while WhatsApp is not available)
    if (this.wa.available()) void this.wa.refresh();
    // …and of those sent through it from another tab or device, or automatically (the rows' lastWa)
    effect(() => {
      const sheet = this.store.sheet();
      if (sheet && this.wa.available()) untracked(() => this.wa.adopt(sheetLastWa(sheet.session.id, sheet.rows)));
    });
    afterNextRender(() => this.focusScan());
    // the lesson fields follow the saved number / title (a reload, another sheet, a save)
    effect(() => {
      const s = this.session();
      const no = s?.lessonNo == null ? '' : String(s.lessonNo);
      const topic = s?.topic ?? '';
      if (this.lessonNoCtrl.value !== no) this.lessonNoCtrl.setValue(no);
      if (this.lessonTopicCtrl.value !== topic) this.lessonTopicCtrl.setValue(topic);
    });
    // focus the scan box as soon as the sheet is rendered
    effect(() => {
      if (this.store.sheet()) queueMicrotask(() => this.focusScan());
    });
    const doc = inject(DOCUMENT);
    const capture = (e: KeyboardEvent) => this.captureScan(e);
    doc.addEventListener('keydown', capture, true);
    this.destroyRef.onDestroy(() => {
      this.destroyed = true;
      this.pendingScans.length = 0;
      doc.removeEventListener('keydown', capture, true);
    });
  }

  /** why the server did not save a row's mark (shown on the row) */
  protected rejectedReason(code: string): string {
    return this.i18n.t(`attendance.sheet.rejectedReason.${code}`);
  }

  /** «أحمد محمد» → «أم» (avatar initials) */
  protected initials(name: string): string {
    const words = name.trim().split(/\s+/).filter(Boolean);
    return words.slice(0, 2).map((w) => w.charAt(0)).join('');
  }

  protected label(status: DisplayStatus): string {
    const o = EFFECTIVE_ATTENDANCE_STATUS.find((s) => s.value === status);
    return o ? this.i18n.l(o.label) : status;
  }

  /** Save «رقم الحصة» / «عنوان الدرس» as typed (an empty number clears it). */
  protected saveLesson() {
    const text = toLatinDigits(this.lessonNoCtrl.value).trim();
    if (text && !/^\d{1,5}$/.test(text)) return this.toast.error({ message: this.i18n.t('attendance.lesson.invalid') });
    const n = text ? Number(text) : null;
    if (n !== null && (n < 1 || n > 32767)) return this.toast.error({ message: this.i18n.t('attendance.lesson.invalid') });
    void this.persistLesson(n, this.lessonTopicCtrl.value.trim() || null);
  }

  /** The suggestion chip «الحصة n؟»: saved only when clicked (the title stays as it is). */
  protected acceptSuggestion(n: number) {
    void this.persistLesson(n);
  }

  private async persistLesson(n: number | null, topic?: string | null) {
    if (!this.canMark() || this.lessonSaving()) return;
    this.lessonSaving.set(true);
    try {
      await this.store.saveLesson(n, topic);
      this.toast.success(this.i18n.t('attendance.lesson.saved'));
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.lessonSaving.set(false);
      this.focusScan();
    }
  }

  protected onScan(input: HTMLInputElement) {
    const code = input.value;
    input.value = '';
    this.handleScan(code);
  }

  /** One scanned / typed code: mark it, or (not on the sheet) run the guest check — after the one in progress, if any. */
  private handleScan(raw: string) {
    const code = raw.trim();
    if (!code || this.destroyed) return;
    if (!this.mayMark()) return this.say('bad', this.i18n.t('attendance.sheet.noPerm'));
    if (this.store.locked()) return this.say('bad', this.i18n.t('attendance.sheet.cancelled'));
    const r = this.store.scan(code);
    if (r) {
      const params = { name: r.row.name, status: this.label(r.status) };
      if (r.repeated) this.say('warn', this.i18n.t('attendance.sheet.scanRepeated', params));
      else this.say(r.status === 'late' ? 'warn' : 'ok', this.i18n.t('attendance.sheet.scanOk', params));
      this.highlight(r.row.studentId);
      return;
    }
    if (this.guestBusy()) {
      this.pendingScans.push(code);
      return this.say('warn', this.i18n.t('attendance.guest.queued', { code }));
    }
    // the guest check tries the code as typed, then as a scanner on the Arabic layout meant it («ٍلإ00001» → ST00001)
    const [first, ...others] = scanCodeForms(code);
    this.runGuestCheck({ code: first ?? code }, code, others);
  }

  /**
   * Not on the sheet (or rejected by the server): guest check → member: mark; otherwise the confirmation dialog. An
   * unknown code is tried again in its other forms (`alternatives`) before saying so.
   */
  private runGuestCheck(q: { code: string } | { studentId: number }, code: string, alternatives: readonly string[] = []) {
    const sessionId = this.store.sessionId();
    if (!sessionId) return;
    this.guestBusy.set(true);
    this.api.guestCheck(sessionId, q).subscribe({
      next: async (check) => {
        try {
          if (this.store.sessionId() !== sessionId) return;
          if (check.memberState === 'member') return this.applyGuest(check);
          const confirmed = await this.openGuest({ sessionId, check, onSheet: this.onSheet() });
          if (confirmed && this.store.sessionId() === sessionId) this.applyGuest(confirmed);
        } finally {
          this.guestDone();
        }
      },
      error: (e) => {
        const unknown = (httpStatus(e) === 404 && apiErrorCode(e) === 'student_not_found') || httpStatus(e) === 422;
        const [next, ...rest] = alternatives;
        if (unknown && next && this.store.sessionId() === sessionId && !this.destroyed) {
          this.guestBusy.set(false);
          return this.runGuestCheck({ code: next }, code, rest);
        }
        this.say('bad', unknown ? this.i18n.t('attendance.sheet.scanNotFound', { code }) : this.toast.message(e));
        this.guestDone();
      },
    });
  }

  /** «طالب من مجموعة أخرى»: pick a student, check, confirm. */
  protected async addGuest() {
    const sessionId = this.store.sessionId();
    if (!sessionId || !this.canMark() || this.guestBusy()) return;
    this.guestBusy.set(true);
    try {
      const confirmed = await this.openGuest({ sessionId, onSheet: this.onSheet() });
      if (confirmed && this.store.sessionId() === sessionId) this.applyGuest(confirmed);
    } finally {
      this.guestDone();
    }
  }

  /** A row the server did not save as guest_unconfirmed (e.g. withdrawn meanwhile): check it again, confirm it as a guest. */
  /**
   * «إزالة من الكشف» on a guest row (added by mistake). An unsaved guest goes at once, here only; a saved one after a
   * confirm, through the server (DELETE; pending marks are saved first). Focus: a keyboard user lands on the next row
   * (or the previous one, or the scan box), a pointer goes back to the scanner — like the status buttons.
   */
  protected async removeGuest(row: AttendanceSheetRow, index: number, e?: MouseEvent) {
    if (!this.canMark() || !row.guest || this.removingId() !== null) return;
    const byKeyboard = !e || e.detail === 0;
    const removed = () => {
      this.toast.success(this.i18n.t('attendance.sheet.guestRemoved', { name: row.name }));
      this.focusAfterRemoval(index, byKeyboard);
    };
    if (this.store.removeUnsavedGuest(row.studentId)) return removed();
    const ok = await this.confirm.ask({
      title: this.i18n.t('attendance.sheet.guestRemoveTitle', { name: row.name }),
      message: this.i18n.t('attendance.sheet.guestRemoveBody'),
      confirmText: this.i18n.t('attendance.sheet.guestRemoveOk'),
      danger: true,
      icon: 'user-minus',
    });
    if (!ok) return;
    this.removingId.set(row.studentId);
    try {
      await this.store.removeSavedGuest(row.studentId);
      removed();
    } catch (err) {
      this.toast.error(err);
    } finally {
      this.removingId.set(null);
    }
  }

  private focusAfterRemoval(index: number, byKeyboard: boolean) {
    afterNextRender(() => {
      const rows = this.host.nativeElement.querySelectorAll<HTMLElement>('.row');
      if (byKeyboard && rows.length) rows.item(Math.min(index, rows.length - 1)).focus();
      else this.focusScan();
    }, { injector: this.injector });
  }

  protected fixRejected(row: AttendanceSheetRow) {
    if (!this.canMark() || this.guestBusy()) return;
    this.runGuestCheck({ studentId: row.studentId }, row.code);
  }

  private openGuest(data: GuestDialogData): Promise<GuestCheckResponse | null> {
    // closed with the page (navigation, logout): its result would land on a sheet that is gone
    return openGuestDialog(this.dialogs, this.i18n.t('attendance.guest.title'), data, this.destroyRef);
  }

  /** The guest check / dialog is over: back to the scanner, then the next code scanned meanwhile. */
  private guestDone() {
    this.guestBusy.set(false);
    this.keyBuffer = '';
    if (this.destroyed) return;
    this.focusScan();
    const next = this.pendingScans.shift();
    if (next) this.handleScan(next);
  }

  /**
   * The guest dialog traps the focus, so a scanner's keystrokes (fast, ending with Enter) would land in it — and its
   * Enter would press the focused button. While a guest check or dialog is open, outside text fields (the dialog's
   * student picker types normally), keystrokes coming faster than SCAN_KEY_GAP_MS apart are collected instead and the
   * code is handled like a scan: marked right away, or queued when it needs a guest check too. A person pressing Enter
   * or Space on a button is not affected (Enter after a pause, or with nothing collected, goes through).
   */
  private captureScan(e: KeyboardEvent) {
    if (!this.guestBusy() || e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    const now = performance.now();
    const fast = now - this.lastKeyAt <= SCAN_KEY_GAP_MS;
    if (e.key === 'Enter') {
      const code = fast ? this.keyBuffer : '';
      this.keyBuffer = '';
      if (!code) return;
      e.preventDefault();
      e.stopPropagation();
      this.handleScan(code);
      return;
    }
    if (e.key.length !== 1 || (e.key === ' ' && !(fast && this.keyBuffer))) {
      this.keyBuffer = '';
      return;
    }
    this.keyBuffer = fast ? this.keyBuffer + e.key : e.key;
    this.lastKeyAt = now;
    e.preventDefault();
    e.stopPropagation();
  }

  /** A checked student joins the sheet (a guest, or a member the loaded sheet did not list) and is checked in like a scan. */
  private applyGuest(c: GuestCheckResponse) {
    if (!this.canMark()) return;
    const { student } = c;
    const row: AttendanceSheetRow = {
      studentId: student.id, code: student.code, name: student.name, nameAr: student.nameAr, phone: student.phone,
      guardianPhone: student.guardianPhone, guardianName: student.guardianName, whatsapp: student.whatsapp,
      enrollmentId: null, status: null, note: null, checkInAt: null, balanceDue: 0, guest: c.memberState !== 'member',
      recitationScore: null, recitationMax: null, homeworkScore: null, homeworkMax: null, resultsUrl: null, lastSent: {},
    };
    const r = this.store.addGuest(row, c.warnings);
    if (!r) return;
    const params = { name: r.row.name, status: this.label(r.status) };
    if (r.repeated) this.say('warn', this.i18n.t('attendance.sheet.scanRepeated', params));
    else if (row.guest) this.say('ok', this.i18n.t('attendance.guest.added', params));
    else this.say(r.status === 'late' ? 'warn' : 'ok', this.i18n.t('attendance.sheet.scanOk', params));
    this.highlight(r.row.studentId);
  }

  /** students the picker offers as already on the sheet (a rejected row can be picked again) */
  private onSheet(): ReadonlySet<number> {
    const rejected = this.store.rejected();
    return new Set(this.store.rows().map((r) => r.studentId).filter((id) => !rejected.has(id)));
  }

  protected setStatus(row: AttendanceSheetRow, status: AttendanceStatus, e?: MouseEvent) {
    if (!this.canMark()) return;
    this.store.mark(row.studentId, status);
    // pointer clicks give focus back to the scanner; keyboard users keep their place
    if (e && e.detail > 0) this.focusScan();
  }

  protected onRowKey(e: KeyboardEvent, row: AttendanceSheetRow, index: number) {
    // typing a score (or anything else in a field) is never a status shortcut
    if (isTypingTarget(e.target)) return;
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

  /* ---------- session marks «التسميع» / «الواجب» ---------- */

  /** A score typed in a box: saved with the statuses (an unmarked student is checked in first). */
  protected onScore(row: AttendanceSheetRow, field: MarkField, value: number | null) {
    if (!this.canMark()) return;
    this.store.setScore(row.studentId, field, value);
  }

  /** Enter / ↓ / ↑ in a score box: the same box on the next / previous row that takes scores. */
  protected moveScore(index: number, field: MarkField, step: 1 | -1) {
    const rows = this.store.rows();
    for (let i = index + step; i >= 0 && i < rows.length; i += step) {
      const id = rows[i]!.studentId;
      if (!this.store.canScore(id)) continue;
      const box = this.scoreBoxes().find((b) => b.testId() === TID.attendance.score(id, field));
      if (box) return box.focus();
    }
  }

  /** why the server refused a score (the box's title) */
  protected scoreRejectedText(studentId: number, field: MarkField): string | null {
    const code = this.store.scoreRejected().get(`${studentId}:${field}`);
    return code ? this.i18n.t(`attendance.marks.rejected.${code}`, { max: formatScore(this.store.scoreMax(studentId, field)) }) : null;
  }

  protected scoreLabel(field: MarkField): string {
    return this.i18n.t(`attendance.marks.${field}`);
  }

  /* ---------- WhatsApp ---------- */

  /** messages sent from this sheet (until it is reloaded), on top of the server's lastSent */
  readonly sent = signal<ReadonlyMap<string, SentMark>>(new Map());

  /**
   * The WhatsApp messages of each row (sheetMessageItems): the absence message of a SAVED absent mark, or the marks
   * messages (guardian, student) of a SAVED present / late row with marks — built with the shared renderer like
   * /reminders (Arabic name and text whatever the UI language, the student's results link). Only the kinds the user
   * may record (canLogReminder), so no link is ever opened unrecorded; nothing on a cancelled session.
   */
  readonly msgItems = computed<ReadonlyMap<number, ReminderItem[]>>(() => {
    const s = this.session();
    if (!s || this.store.locked()) return new Map();
    const c = this.center();
    const templates: Partial<Record<ReminderKind, string | null>> = {};
    for (const k of REMINDER_KINDS) templates[k] = c?.[REMINDER_TEMPLATE_FIELD[k]] ?? null;
    const center = { templates, name: c?.nameAr || this.app.tenant()?.nameAr || '' };
    const user = this.auth.user();
    const items = sheetMessageItems(this.store.rows(), { absent: this.store.savedAbsent(), results: this.store.savedResults() }, s, center,
      (kind) => canLogReminder(user, kind));
    // what this sheet sent, and what this tab sent through the center's number (none while WhatsApp is not available)
    const direct = this.wa.sentAt();
    const sent = direct.size ? new Map([...[...direct].map(([k, at]) => [k, { at, logged: true }] as const), ...this.sent()]) : this.sent();
    return new Map([...items].map(([id, list]) => [id, withSent(list, sent)]));
  });
  /** every message in row order (the queue walks it) */
  readonly msgList = computed(() => [...this.msgItems().values()].flat());
  /** «إرسال للتالي»: the next message not sent yet (never one to a number that asked to stop messages) */
  readonly queue = computed(() => queueStatus(this.msgList().filter((m) => !this.wa.isOptedOut(m.key)), new Set()));
  /** the blocked hint links to the student page (to add a mobile) / the WhatsApp templates (to shorten the text) */
  readonly canOpenStudent = computed(() => this.auth.can('student:read'));
  readonly canEditTemplates = computed(() => this.auth.can('settings:center'));
  protected readonly messageMax = REMINDER_MESSAGE_MAX;
  protected readonly isSent = isSent;

  /** «ولي الأمر» / «الطالب» */
  protected audience(item: ReminderItem): string {
    return this.i18n.t(item.kind === 'result_student' ? 'attendance.wa.student' : 'attendance.wa.guardian');
  }

  /**
   * The link opens WhatsApp by itself (click, keyboard or middle click); the message is recorded at once (every item
   * shown is one the user may log). A failed log keeps the message as sent, flagged as not recorded, with a toast.
   */
  protected logWhatsapp(item: ReminderItem, e?: MouseEvent) {
    if (e && e.type === 'auxclick' && e.button !== 1) return;
    if (!item.link || !item.phone || this.store.locked()) {
      e?.preventDefault();
      return;
    }
    const at = new Date().toISOString();
    this.sent.update((m) => new Map(m).set(item.key, { at, logged: true }));
    this.reminders.log({ kind: item.kind, studentId: item.studentId, phone: item.phone, message: item.message, ref: item.ref }).subscribe({
      next: (entry) => this.sent.update((m) => new Map(m).set(item.key, { at: entry.sentAt, logged: true })),
      error: (err) => {
        this.sent.update((m) => new Map(m).set(item.key, { at, logged: false }));
        this.toast.error({ message: this.i18n.t('attendance.sheet.whatsappNotLogged', { reason: this.toast.message(err) }) });
      },
    });
  }

  /**
   * A message of a kind sent through the center's WhatsApp Business number (WaSendService, mode `api`): no tab opens,
   * it is marked sent and its status chip follows; a refusal falls back to the wa.me link + logWhatsapp() exactly as
   * before Phase 5 (except a number that asked to stop messages). `force`: «إعادة الإرسال» of a failed one.
   */
  protected async sendDirect(item: ReminderItem, force = false) {
    if (!item.link || !item.phone || this.store.locked()) return;
    const r = await this.wa.send(item, () => this.logWhatsapp(item), { force });
    if (r === 'sent') this.sent.update((m) => new Map(m).set(item.key, { at: this.wa.delivery(item.key)?.at ?? new Date().toISOString(), logged: true }));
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
