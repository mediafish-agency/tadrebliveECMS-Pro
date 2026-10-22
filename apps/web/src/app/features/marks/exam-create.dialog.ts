import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, FormRecord, ReactiveFormsModule, Validators } from '@angular/forms';
import {
  TuiButton, TuiCalendar, TuiCheckbox, TuiDropdown, TuiError, TuiIcon, TuiInput, TuiLabel, TuiNotification, TuiNumberFormat, TuiTextfield,
} from '@taiga-ui/core';
import { TuiButtonLoading, TuiInputDate, TuiInputNumber, TuiSkeleton, TuiTextarea } from '@taiga-ui/kit';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { startWith } from 'rxjs';
import { MARKS_LIMITS, TID, cairoToday, type CreateExamsResponse, type ExamGroupOption } from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { EcmsDialogs, dialogContext } from '../../core/ui/dialogs';
import { LatinDigits } from '../../shared/forms/latin-digits';
import { ExamsApi } from './exams-api';

export interface ExamCreateData {
  groupId: number;
  groupName?: string | null;
}

/** Opens «اختبار جديد» for a group; resolves with the created series, or null when dismissed. `label` is translated. */
export function openExamCreate(dialogs: EcmsDialogs, label: string, data: ExamCreateData): Promise<CreateExamsResponse | null> {
  return dialogs.open<CreateExamsResponse, ExamCreateData>(ExamCreateDialog, { data, label, size: 'm' });
}

const twoDecimals = (n: number) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6;

/**
 * «اختبار جديد»: title, date, maximum, notes → POST API.exams.create. «إنشاء في جميع مجموعاتك للمادة نفسها والصف نفسه» lists
 * the group's equivalent groups (same teacher, subject and grade, open, in the user's scope: GET API.exams.groups) as
 * tick boxes, all ticked; the same exam is then created in each (one series, one sheet per group).
 */
@Component({
  selector: 'ecms-exam-create-dialog',
  imports: [
    ReactiveFormsModule, TuiButton, TuiButtonLoading, TuiCalendar, TuiCheckbox, TuiDropdown, TuiError, TuiIcon, TuiInput, TuiInputDate, TuiInputNumber,
    TuiLabel, TuiNotification, TuiNumberFormat, TuiSkeleton, TuiTextarea, TuiTextfield, TranslocoDirective, LatinDigits, ...I18N_PIPES,
  ],
  providers: [provideTranslocoScope('marks')],
  template: `
    <div class="content" *transloco="let t" [attr.data-testid]="TID.exam.dialog">
      @if (data.groupName) {
        <p class="group"><tui-icon icon="@tui.users" aria-hidden="true" /><bdi class="trunc">{{ data.groupName }}</bdi></p>
      }
      @if (closed()) {
        <div tuiNotification appearance="warning" size="m" icon="@tui.lock">{{ t('marks.exam.dialog.closed') }}</div>
      }

      <form [formGroup]="form" class="grid" (submit.prevent)="submit()" novalidate>
        <tui-textfield class="wide">
          <label tuiLabel>{{ t('marks.exam.dialog.name') }}<span class="req" aria-hidden="true">*</span></label>
          <input tuiInput formControlName="title" autocomplete="off" [maxlength]="limits.examTitleMax" [placeholder]="t('marks.exam.dialog.namePlaceholder')"
                 [attr.data-testid]="TID.exam.title" />
        </tui-textfield>
        <tui-textfield>
          <label tuiLabel>{{ t('marks.exam.dialog.date') }}<span class="req" aria-hidden="true">*</span></label>
          <input tuiInputDate formControlName="examDate" [attr.data-testid]="TID.exam.date" />
          <tui-calendar *tuiDropdown />
        </tui-textfield>
        <div>
          <tui-textfield ecmsLatinDigits>
            <label tuiLabel>{{ t('marks.exam.dialog.max') }}<span class="req" aria-hidden="true">*</span></label>
            <input tuiInputNumber dir="ltr" formControlName="maxScore" [min]="0" [max]="limits.maxScoreMax" [tuiNumberFormat]="{ maximumFractionDigits: 2 }"
                   [attr.data-testid]="TID.exam.max" />
          </tui-textfield>
          @if (maxInvalid()) { <tui-error [error]="t('marks.exam.dialog.maxInvalid', { max: limits.maxScoreMax })" /> }
        </div>
        <tui-textfield class="wide">
          <label tuiLabel>{{ t('marks.exam.dialog.notes') }}</label>
          <textarea tuiTextarea formControlName="notes" [min]="2" [max]="5" [maxlength]="limits.examNotesMax" [attr.data-testid]="TID.exam.notes"></textarea>
        </tui-textfield>
      </form>

      @if (loadingGroups()) {
        <span class="sk" [tuiSkeleton]="true">— — — — — — — — — — — —</span>
      } @else if (others().length) {
        <section class="series">
          <label tuiLabel class="check strong">
            <input tuiCheckbox type="checkbox" [formControl]="allGroups" [attr.data-testid]="TID.exam.allGroups" />
            {{ t('marks.exam.dialog.allGroups') }}
          </label>
          <p class="hint">{{ t('marks.exam.dialog.allGroupsHint') }}</p>
          @if (allGroupsOn()) {
            <ul class="groups" [formGroup]="picks">
              @if (current(); as c) {
                <li class="opt current">
                  <label tuiLabel class="check">
                    <input tuiCheckbox type="checkbox" [formControl]="currentPick" [attr.data-testid]="TID.exam.group(c.groupId)" />
                    <span class="g-name"><bdi class="trunc">{{ c.name }}</bdi><small>{{ t('marks.exam.dialog.thisGroup') }}</small></span>
                  </label>
                  <span class="g-meta num">{{ t('marks.exam.dialog.members', { n: (c.members | num) }) }}</span>
                </li>
              }
              @for (g of others(); track g.groupId) {
                <li class="opt">
                  <label tuiLabel class="check">
                    <input tuiCheckbox type="checkbox" [formControlName]="key(g.groupId)" [attr.data-testid]="TID.exam.group(g.groupId)" />
                    <span class="g-name"><bdi class="trunc">{{ g.name }}</bdi></span>
                  </label>
                  <span class="g-meta num">{{ t('marks.exam.dialog.members', { n: (g.members | num) }) }}</span>
                </li>
              }
            </ul>
          }
        </section>
      }

      <footer class="actions">
        <button tuiButton appearance="secondary" type="button" (click)="ctx.dismiss()" [disabled]="busy()">{{ t('common.cancel') }}</button>
        <button tuiButton appearance="accent" type="button" iconStart="@tui.file-plus" [loading]="busy()" (click)="submit()"
                [disabled]="closed() || loadingGroups()" [attr.data-testid]="TID.exam.submit">
          {{ chosen().length > 1 ? t('marks.exam.dialog.submitN', { n: (chosen().length | num) }) : t('marks.exam.dialog.submit') }}
        </button>
      </footer>
    </div>
  `,
  styles: `
    .content { display: flex; flex-direction: column; gap: var(--ecms-space-4); }
    .group {
      display: flex; align-items: center; gap: var(--ecms-space-2); margin: 0; padding: var(--ecms-space-2) var(--ecms-space-3);
      border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2); font-weight: 600; min-inline-size: 0;
      tui-icon { font-size: 22px; color: var(--ecms-text-3); flex: none; }
    }
    .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--ecms-space-3) var(--ecms-space-4); align-items: start; }
    .wide { grid-column: 1 / -1; }
    .req { color: var(--ecms-bad); margin-inline-start: 2px; }
    .sk { display: block; block-size: 44px; border-radius: var(--ecms-radius-m); }
    .series { display: flex; flex-direction: column; gap: var(--ecms-space-2); padding: var(--ecms-space-3); border-radius: var(--ecms-radius-l);
      border: 1px solid var(--ecms-border); }
    .check { display: flex; align-items: center; gap: var(--ecms-space-2); min-block-size: 44px; min-inline-size: 0; }
    .strong { font-weight: 600; }
    .hint { margin: 0; color: var(--ecms-text-2); font: var(--tui-typography-body-s); }
    .groups { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
    .opt { display: flex; align-items: center; justify-content: space-between; gap: var(--ecms-space-3); min-inline-size: 0;
      border-block-start: 1px solid var(--ecms-border); }
    .g-name { display: flex; flex-direction: column; min-inline-size: 0; small { color: var(--ecms-text-3); font-size: 12px; } }
    .g-meta { flex: none; color: var(--ecms-text-2); font: var(--tui-typography-body-s); }
    .actions {
      display: flex; justify-content: flex-end; gap: var(--ecms-space-2);
      padding-block-start: var(--ecms-space-4); border-block-start: 1px solid var(--ecms-border);
    }
    @media (max-width: 600px) {
      .grid { grid-template-columns: minmax(0, 1fr); }
      .actions { flex-direction: column-reverse; button { inline-size: 100%; } }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ExamCreateDialog {
  protected readonly ctx = dialogContext<ExamCreateData, CreateExamsResponse>();
  protected readonly data = this.ctx.data;
  private api = inject(ExamsApi);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  protected readonly TID = TID;
  protected readonly limits = MARKS_LIMITS;

  readonly form = new FormGroup({
    title: new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.maxLength(MARKS_LIMITS.examTitleMax)] }),
    /** 'YYYY-MM-DD' (Taiga InputDate keeps ISO strings through the app-wide transformer) */
    examDate: new FormControl<string | null>(cairoToday(), Validators.required),
    maxScore: new FormControl<number | null>(20, Validators.required),
    notes: new FormControl('', { nonNullable: true }),
  });
  readonly allGroups = new FormControl(false, { nonNullable: true });
  /** the group itself: always part of the series (ticked, disabled) */
  readonly currentPick = new FormControl({ value: true, disabled: true }, { nonNullable: true });
  readonly picks = new FormRecord<FormControl<boolean>>({});

  readonly options = signal<ExamGroupOption[]>([]);
  readonly loadingGroups = signal(true);
  readonly busy = signal(false);
  readonly submitted = signal(false);
  readonly current = computed(() => this.options().find((g) => g.current) ?? null);
  readonly others = computed(() => this.options().filter((g) => !g.current));
  /** the group itself is closed or archived: no exam can be created in it */
  readonly closed = computed(() => !this.loadingGroups() && !this.current());
  readonly allGroupsOn = toSignal(this.allGroups.valueChanges.pipe(startWith(false)), { initialValue: false });
  private readonly picked = toSignal(this.picks.valueChanges, { initialValue: {} as Record<string, boolean> });
  private readonly maxValue = toSignal(this.form.controls.maxScore.valueChanges.pipe(startWith(20 as number | null)), { initialValue: 20 as number | null });
  /** the groups the exam will be created in, the current one first */
  readonly chosen = computed<number[]>(() => {
    const c = this.current();
    if (!c) return [];
    if (!this.allGroupsOn()) return [c.groupId];
    const picked = this.picked();
    return [c.groupId, ...this.others().filter((g) => picked[this.key(g.groupId)] ?? this.picks.get(this.key(g.groupId))?.value).map((g) => g.groupId)];
  });
  readonly maxInvalid = computed(() => {
    const v = this.maxValue();
    if (v === null || v === undefined) return this.submitted();
    return !(v > 0 && v <= MARKS_LIMITS.maxScoreMax && twoDecimals(v));
  });

  constructor() {
    this.api.groups(this.data.groupId).subscribe({
      next: (list) => {
        for (const g of list) if (!g.current) this.picks.addControl(this.key(g.groupId), new FormControl(true, { nonNullable: true }));
        this.options.set(list);
        this.loadingGroups.set(false);
      },
      error: (e) => {
        this.loadingGroups.set(false);
        this.toast.error(e);
      },
    });
  }

  protected key(groupId: number): string {
    return `g${groupId}`;
  }

  submit() {
    if (this.busy() || this.closed()) return;
    this.submitted.set(true);
    this.form.markAllAsTouched();
    const v = this.form.getRawValue();
    const title = v.title.trim();
    if (!title || !v.examDate || this.maxInvalid() || v.maxScore === null) {
      this.toast.info(this.i18n.t('marks.exam.dialog.invalid'));
      return;
    }
    const groupIds = this.chosen();
    this.busy.set(true);
    this.ctx.busy(true);
    this.api.create({ groupIds, title, examDate: v.examDate, maxScore: v.maxScore, notes: v.notes.trim() || null }).subscribe({
      next: (r) => {
        this.busy.set(false);
        this.ctx.busy(false);
        this.toast.success(r.exams.length > 1
          ? this.i18n.t('marks.exam.dialog.createdN', { n: r.exams.length })
          : this.i18n.t('marks.exam.dialog.created'));
        this.ctx.close(r);
      },
      error: (e) => {
        this.busy.set(false);
        this.ctx.busy(false);
        this.toast.error(e);
      },
    });
  }
}
