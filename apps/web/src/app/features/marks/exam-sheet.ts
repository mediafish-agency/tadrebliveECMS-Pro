import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { TuiButton, TuiHint, TuiIcon, TuiLoader } from '@taiga-ui/core';
import { TuiButtonLoading, TuiSkeleton } from '@taiga-ui/kit';
import { TranslocoDirective } from '@jsverse/transloco';
import {
  EFFECTIVE_ATTENDANCE_STATUS, REMINDER_MESSAGE_MAX, TID, WA_TID, canLogReminder, markPercent, markRating, markRatingDef,
  type AttendanceStatus, type ExamSheetRow, type ReminderKind,
} from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';
import { AppContext } from '../../core/context/app-context';
import { Toast } from '../../core/feedback/toast.service';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { EmptyState } from '../../shared/ui/empty-state';
import { BillingApi } from '../payments/billing-api';
import { RemindersApi } from '../reminders/reminders-api';
import { readScore } from './exam-sheet.state';
import { ExamSheetStore } from './exam-sheet.store';
import { examQueue, examWaRows, sentAt, type ExamWaItem, type ExamWaRow } from './exam-wa';
import { sheetLastWa } from '../whatsapp/wa-send.model';
import { WaSendService } from '../whatsapp/wa-send.service';
import { WaStatusChip } from '../whatsapp/wa-status-chip';

const ATTENDANCE_ICON: Record<AttendanceStatus, string> = { present: 'circle-check', late: 'clock', excused: 'clipboard-pen', absent: 'circle-x' };

/**
 * The exam sheet (inside the exam page): one row per student — a score box out of the maximum (Arabic digits accepted),
 * «غائب», a note, the percentage and rating as typed; autosave with a sticky status bar. Once the exam is published,
 * every saved score gets its WhatsApp results, one plain link per recipient («ولي الأمر» / «الطالب», docs/DESIGN.md §5c),
 * and «إرسال للتالي» walks the ones not sent yet, one tap each.
 */
@Component({
  selector: 'ecms-exam-sheet',
  imports: [RouterLink, TuiButton, TuiButtonLoading, TuiHint, TuiIcon, TuiLoader, TuiSkeleton, TranslocoDirective, EmptyState, WaStatusChip, ...I18N_PIPES],
  templateUrl: './exam-sheet.html',
  styleUrl: './exam-sheet.scss',
  host: { '(window:beforeunload)': 'onBeforeUnload($event)' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ExamSheetView {
  protected readonly store = inject(ExamSheetStore);
  private auth = inject(AuthService);
  private i18n = inject(I18nService);
  private toast = inject(Toast);
  private app = inject(AppContext);
  private reminders = inject(RemindersApi);
  /** Phase 5: a kind in `api` mode is sent through the center's WhatsApp Business number (the plain wa.me link otherwise) */
  protected readonly wa = inject(WaSendService);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly TID = TID;
  protected readonly WA_TID = WA_TID;
  protected readonly attendanceIcon = ATTENDANCE_ICON;
  protected readonly messageMax = REMINDER_MESSAGE_MAX;

  /** may enter scores (exam:mark) */
  protected readonly canMark = computed(() => this.auth.can('exam:mark'));
  protected readonly canOpenStudent = computed(() => this.auth.can('student:read'));
  protected readonly canEditTemplates = computed(() => this.auth.can('settings:center'));
  private readonly center = toSignal(inject(BillingApi).centerSettings(), { initialValue: null });
  /** messages sent from this page (until it is reloaded), by reminderKey */
  protected readonly sent = signal<ReadonlyMap<string, string>>(new Map());

  protected readonly exam = computed(() => this.store.sheet()?.exam ?? null);
  /** the WhatsApp results of every saved score of a published exam, for the kinds the user may send */
  protected readonly waRows = computed<ReadonlyMap<number, ExamWaRow>>(() => {
    const c = this.center();
    const user = this.auth.user();
    return examWaRows(this.store.sheet(), this.store.savedScores(), {
      templates: { exam: c?.waExamTemplate ?? null, exam_student: c?.waExamStudentTemplate ?? null },
      name: c?.nameAr || this.app.tenant()?.nameAr || '',
    }, (kind: ReminderKind) => canLogReminder(user, kind));
  });
  protected readonly queue = computed(() => examQueue(this.store.sheet(), this.waRows(), this.allSent(), (key) => this.wa.isOptedOut(key)));
  /** the queue bar shows once the exam is published and the user may send results */
  protected readonly showQueue = computed(() => this.store.published() && this.waRows().size > 0);

  constructor() {
    // the statuses of the messages this tab sent through the center's number (nothing while WhatsApp is not available)
    if (this.wa.available()) void this.wa.refresh();
    // …and of those sent through it from another tab or device, or automatically (the rows' lastWa)
    effect(() => {
      const sheet = this.store.sheet();
      if (sheet && this.wa.available()) untracked(() => this.wa.adopt(sheetLastWa(sheet.exam.id, sheet.rows)));
    });
  }

  protected label(status: AttendanceStatus): string {
    const o = EFFECTIVE_ATTENDANCE_STATUS.find((s) => s.value === status);
    return o ? this.i18n.l(o.label) : status;
  }

  /** «أحمد محمد» → «أم» (avatar initials) */
  protected initials(name: string): string {
    return name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w.charAt(0)).join('');
  }

  /** The percentage and rating of what the box holds now (nothing while it is empty or invalid). */
  protected grade(studentId: number): { percent: number; rating: string; tone: string } | null {
    const d = this.store.draft(studentId);
    if (d.absent || this.store.problems().has(studentId)) return null;
    const p = readScore(d.text);
    const max = this.store.maxScore();
    if (!p.ok || p.value === null) return null;
    const percent = markPercent(p.value, max);
    const rating = markRating(p.value, max);
    if (percent === null || !rating) return null;
    const def = markRatingDef(rating);
    return { percent, rating: this.i18n.l(def.label), tone: def.color };
  }

  protected problemText(studentId: number): string | null {
    const p = this.store.problems().get(studentId);
    if (p === 'format') return this.i18n.t('marks.exam.sheet.problem.format');
    if (p === 'range') return this.i18n.t('marks.exam.sheet.problem.range', { max: this.store.maxScore() });
    const r = this.store.rejected().get(studentId);
    return r ? this.i18n.t(`marks.exam.sheet.rejected.${r}`) : null;
  }

  protected sentAt(row: ExamSheetRow, item: ExamWaItem): string | null {
    return sentAt(row, item, this.allSent());
  }

  /** what this page sent, and what this tab sent through the center's number (none while WhatsApp is not available) */
  private readonly allSent = computed<ReadonlyMap<string, string>>(() => {
    const direct = this.wa.sentAt();
    return direct.size ? new Map([...direct, ...this.sent()]) : this.sent();
  });

  /** The box shows the cleaned text (Latin digits, letters dropped), like the attendance sheet's score boxes. */
  protected onScore(row: ExamSheetRow, e: Event) {
    const el = e.target as HTMLInputElement;
    this.store.setScore(row.studentId, el.value);
    const text = this.store.draft(row.studentId).text;
    if (el.value !== text) el.value = text;
  }

  protected toggleAbsent(row: ExamSheetRow) {
    if (!this.canMark()) return;
    this.store.setAbsent(row.studentId, !this.store.draft(row.studentId).absent);
  }

  protected onNote(row: ExamSheetRow, e: Event) {
    this.store.setNote(row.studentId, (e.target as HTMLInputElement).value);
  }

  /** Enter / ↓ go to the next row's score box, ↑ to the previous one (a quick column of scores). */
  protected onScoreKey(e: KeyboardEvent, index: number) {
    const down = e.key === 'Enter' || e.key === 'ArrowDown';
    if (!down && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const boxes = this.host.nativeElement.querySelectorAll<HTMLInputElement>('input.score');
    const next = boxes.item(Math.max(0, Math.min(boxes.length - 1, index + (down ? 1 : -1))));
    next?.focus();
    next?.select();
  }

  /**
   * The WhatsApp link opens the chat by itself (click, keyboard, middle click); the message is recorded here
   * (POST API.reminders.log, kind 'exam' / 'exam_student', ref.examId). A failed log keeps it marked as sent and says so.
   */
  protected send(item: ExamWaItem, e?: MouseEvent) {
    if (e && e.type === 'auxclick' && e.button !== 1) return;
    if (!item.link || !item.phone) {
      e?.preventDefault();
      return;
    }
    this.sent.update((m) => new Map(m).set(item.key, new Date().toISOString()));
    this.reminders.log({ kind: item.kind, studentId: item.studentId, phone: item.phone, message: item.message, ref: item.ref }).subscribe({
      error: (err) => this.toast.error({ message: this.i18n.t('marks.exam.sheet.waNotLogged', { reason: this.toast.message(err) }) }),
    });
  }

  /**
   * A result of a kind sent through the center's WhatsApp Business number (WaSendService, mode `api`): no tab opens, it
   * is marked sent and its status chip follows; a refusal falls back to the wa.me link + send() exactly as before Phase 5
   * (except a number that asked to stop messages). `force`: «إعادة الإرسال» of a failed one.
   */
  protected async sendDirect(item: ExamWaItem, force = false) {
    if (!item.link || !item.phone) return;
    const r = await this.wa.send(item, () => this.send(item), { force });
    if (r === 'sent') this.sent.update((m) => new Map(m).set(item.key, this.wa.delivery(item.key)?.at ?? new Date().toISOString()));
  }

  protected onBeforeUnload(e: BeforeUnloadEvent) {
    if (this.store.pending().length || this.store.saving()) {
      this.store.saveNow();
      e.preventDefault();
    }
  }
}
