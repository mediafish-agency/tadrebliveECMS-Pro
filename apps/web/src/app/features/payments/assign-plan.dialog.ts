import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MAT_DIALOG_DATA, MatDialog, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { catchError, map, of } from 'rxjs';
import {
  PLAN_TYPES, installmentModel, round2, studentPlanModel,
  type AssignPlanRequest, type M2O, type SelectionOption,
} from '@ecms/shared';
import { ModelApi } from '../../core/api/model-api.service';
import { Toast } from '../../core/feedback/toast.service';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { I18nService } from '../../core/i18n/i18n.service';
import { RecordPicker, type PickedRecord } from '../students/record-picker';
import { BillingApi } from './billing-api';
import { cairoTodayDate } from './dates';
import { buildPlanRequest, planPreview, previewFor, type DiscountType, type PlanFormValue, type PlanPreview } from './plan-preview';

export interface AssignPlanData {
  studentId: number;
  /** preselect an enrollment */
  enrollmentId?: number | null;
}

export function openAssignPlan(dialog: MatDialog, data: AssignPlanData) {
  return dialog.open<AssignPlanDialog, AssignPlanData, boolean>(AssignPlanDialog, { data, width: '760px', maxWidth: '96vw' });
}

const DISCOUNT_TYPES: SelectionOption[] = studentPlanModel.fields['discountType']?.options ?? [];
const DISCOUNT_REASONS: SelectionOption[] = studentPlanModel.fields['discountReason']?.options ?? [];
const KIND_OPTIONS: SelectionOption[] = installmentModel.fields['kind']?.options ?? [];

/** تعيين خطة: plan template + start date + discount → server preview of the installments → confirm. */
@Component({
  selector: 'ecms-assign-plan-dialog',
  imports: [
    ReactiveFormsModule, MatButtonModule, MatDatepickerModule, MatDialogModule, MatFormFieldModule, MatIconModule, MatInputModule,
    MatProgressBarModule, MatSelectModule, TranslocoDirective, RecordPicker, ...I18N_PIPES,
  ],
  providers: [provideTranslocoScope('payments')],
  template: `
    <ng-container *transloco="let t">
      <h2 mat-dialog-title>{{ t('payments.plan.title') }}</h2>
      <mat-dialog-content>
        <form [formGroup]="form" class="grid">
          <ecms-record-picker class="wide" model="payment-plan" [fields]="['nameAr', 'nameEn', 'type', 'amount', 'installmentsCount']"
            [label]="t('payments.plan.plan')" [subtitle]="planSubtitle" [(value)]="plan" required />

          <mat-form-field appearance="outline">
            <mat-label>{{ t('payments.plan.enrollment') }}</mat-label>
            <mat-select formControlName="enrollmentId">
              <mat-option [value]="null">{{ t('payments.plan.noEnrollment') }}</mat-option>
              @for (e of enrollments(); track e.id) { <mat-option [value]="e.id">{{ e.display }}</mat-option> }
            </mat-select>
          </mat-form-field>

          <mat-form-field appearance="outline">
            <mat-label>{{ t('payments.plan.startDate') }}</mat-label>
            <input matInput [matDatepicker]="dp" formControlName="startDate" />
            <mat-datepicker-toggle matIconSuffix [for]="dp" />
            <mat-datepicker #dp />
          </mat-form-field>

          <mat-form-field appearance="outline">
            <mat-label>{{ t('payments.plan.discountType') }}</mat-label>
            <mat-select formControlName="discountType">
              @for (o of discountTypes; track o.value) { <mat-option [value]="o.value">{{ o.label | l }}</mat-option> }
            </mat-select>
          </mat-form-field>

          @if (discountType() !== 'none') {
            <mat-form-field appearance="outline">
              <mat-label>{{ t('payments.plan.discountValue') }}</mat-label>
              <input matInput type="number" min="0" formControlName="discountValue" dir="ltr" />
              <span matTextSuffix>{{ discountType() === 'percent' ? '%' : t('payments.collect.egp') }}</span>
            </mat-form-field>
            <mat-form-field appearance="outline">
              <mat-label>{{ t('payments.plan.discountReason') }}</mat-label>
              <mat-select formControlName="discountReason">
                <mat-option [value]="null">—</mat-option>
                @for (o of discountReasons; track o.value) { <mat-option [value]="o.value">{{ o.label | l }}</mat-option> }
              </mat-select>
            </mat-form-field>
          }
        </form>

        @if (busy()) { <mat-progress-bar mode="indeterminate" /> }

        @if (preview(); as rows) {
          @if (rows.length) {
            <div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>{{ t('payments.plan.colSeq') }}</th><th>{{ t('payments.plan.colKind') }}</th><th>{{ t('payments.plan.colDue') }}</th>
                    <th class="end">{{ t('payments.plan.colAmount') }}</th><th class="end">{{ t('payments.plan.colDiscount') }}</th>
                    <th class="end">{{ t('payments.plan.colNet') }}</th>
                  </tr>
                </thead>
                <tbody>
                  @for (r of rows; track $index) {
                    <tr>
                      <td class="num">{{ r.seqNo }}</td>
                      <td>{{ kindLabel(r.kind) }} @if (r.periodMonth) { <small>· {{ r.periodMonth | appDate: 'month' }}</small> }</td>
                      <td class="num">{{ r.dueDate | appDate }}</td>
                      <td class="end num">{{ r.amount | money }}</td>
                      <td class="end num">{{ r.discountAmount | money }}</td>
                      <td class="end num strong">{{ r.amount - r.discountAmount | money }}</td>
                    </tr>
                  }
                </tbody>
                <tfoot>
                  <tr><td colspan="5">{{ t('payments.plan.total') }}</td><td class="end num strong">{{ previewTotal() | money }}</td></tr>
                </tfoot>
              </table>
            </div>
          } @else {
            <p class="muted">{{ t('payments.plan.previewEmpty') }}</p>
          }
        } @else {
          <p class="muted">{{ t('payments.plan.previewHint') }}</p>
        }
      </mat-dialog-content>
      <mat-dialog-actions align="end">
        <button mat-button type="button" mat-dialog-close>{{ t('common.cancel') }}</button>
        <button mat-stroked-button type="button" (click)="runPreview()" [disabled]="!plan() || busy()">
          <mat-icon>visibility</mat-icon>{{ t('payments.plan.preview') }}
        </button>
        <button mat-flat-button type="button" (click)="confirm()" [disabled]="!canConfirm()">
          <mat-icon>check</mat-icon>{{ t('payments.plan.confirm') }}
        </button>
      </mat-dialog-actions>
    </ng-container>
  `,
  styles: `
    .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px 16px; padding-block-start: 8px; }
    .wide { grid-column: 1 / -1; margin-block-end: 12px; }
    @media (max-width: 600px) { .grid { grid-template-columns: 1fr; } }
    .table-wrap { overflow-x: auto; margin-block-start: 8px; }
    table { inline-size: 100%; border-collapse: collapse; font-size: 0.875rem; }
    th, td { padding: 6px 8px; text-align: start; border-block-end: 1px solid var(--mat-sys-outline-variant); white-space: nowrap; }
    th { color: var(--mat-sys-on-surface-variant); font-weight: 600; }
    tfoot td { font-weight: 700; border-block-end: 0; }
    .end { text-align: end; }
    .strong { font-weight: 700; }
    small, .muted { color: var(--mat-sys-on-surface-variant); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AssignPlanDialog {
  private data = inject<AssignPlanData>(MAT_DIALOG_DATA);
  private ref = inject(MatDialogRef<AssignPlanDialog, boolean>);
  private billing = inject(BillingApi);
  private api = inject(ModelApi);
  private toast = inject(Toast);
  private i18n = inject(I18nService);

  protected readonly discountTypes = DISCOUNT_TYPES;
  protected readonly discountReasons = DISCOUNT_REASONS;

  readonly plan = signal<PickedRecord | null>(null);
  readonly busy = signal(false);
  /** last server preview, tagged with the request it was generated for */
  private readonly previewed = signal<PlanPreview | null>(null);

  readonly form = new FormGroup({
    enrollmentId: new FormControl<number | null>(this.data.enrollmentId ?? null),
    startDate: new FormControl<Date>(cairoTodayDate(), { nonNullable: true }),
    discountType: new FormControl<DiscountType>('none', { nonNullable: true }),
    discountValue: new FormControl<number | null>(null),
    discountReason: new FormControl<string | null>(null),
  });
  readonly discountType = toSignal(this.form.controls.discountType.valueChanges, { initialValue: 'none' as DiscountType });
  private readonly formValue = toSignal<PlanFormValue, PlanFormValue>(this.form.valueChanges.pipe(map(() => this.form.getRawValue())), {
    initialValue: this.form.getRawValue(),
  });

  /** what Confirm would send right now (plan picker + form) */
  readonly request = computed<AssignPlanRequest | null>(() => buildPlanRequest(this.plan()?.id, this.formValue(), cairoTodayDate()));
  /** the preview, only while it still matches the current plan / start date / discount / group */
  readonly preview = computed(() => previewFor(this.previewed(), this.request()));
  /** Confirm assigns exactly what was previewed: changing anything requires a new preview */
  readonly canConfirm = computed(() => !this.busy() && this.preview() !== null);

  /** the student's active enrollments (a plan may be tied to one group) */
  readonly enrollments = toSignal(
    this.api
      .search<{ groupId: M2O | null }>('enrollment', {
        domain: { and: [['studentId', '=', this.data.studentId], ['state', 'in', ['active', 'waitlist']]] },
        fields: ['groupId', 'state'],
        limit: 50,
      })
      .pipe(
        map((r) => r.records.map((e) => ({ id: e.id, display: e.groupId?.display ?? `#${e.id}` }))),
        catchError(() => of([] as M2O[])),
      ),
    { initialValue: [] as M2O[] },
  );

  readonly previewTotal = computed(() => round2((this.preview() ?? []).reduce((s, r) => s + r.amount - r.discountAmount, 0)));

  protected planSubtitle = (r: PickedRecord): string | null => {
    const type = PLAN_TYPES.find((o) => o.value === r['type']);
    const parts = [type ? this.i18n.l(type.label) : null, r['amount'] != null ? `${r['amount']} ج.م` : null];
    return parts.filter(Boolean).join(' · ') || null;
  };

  protected kindLabel(kind: string): string {
    const o = KIND_OPTIONS.find((k) => k.value === kind);
    return o ? this.i18n.l(o.label) : kind;
  }

  runPreview() {
    const req = this.request();
    if (!req || this.busy()) return;
    this.busy.set(true);
    this.billing.previewPlan({ ...req, studentId: this.data.studentId }).subscribe({
      next: (rows) => {
        // tagged with its request: if the inputs changed while it loaded, it is never shown as current
        this.previewed.set(planPreview(req, rows));
        this.busy.set(false);
      },
      error: (e) => {
        this.busy.set(false);
        this.toast.error(e);
      },
    });
  }

  confirm() {
    const req = this.request();
    if (!req || !this.canConfirm()) return;
    this.busy.set(true);
    this.billing.assignPlan(this.data.studentId, req).subscribe({
      next: () => {
        this.busy.set(false);
        this.toast.success(this.i18n.t('payments.plan.assigned'));
        this.ref.close(true);
      },
      error: (e) => {
        this.busy.set(false);
        this.toast.error(e);
      },
    });
  }
}
