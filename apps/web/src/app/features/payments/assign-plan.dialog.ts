import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { TuiButton, TuiCalendar, TuiDataList, TuiIcon, TuiLabel, TuiNotification, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiChevron, TuiInputDate, TuiInputNumber, TuiSelect, TuiSkeleton } from '@taiga-ui/kit';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { catchError, map, of, tap } from 'rxjs';
import {
  PLAN_TYPES, TID, cairoToday, installmentModel, round2, studentPlanModel,
  type AssignPlanRequest, type M2O, type SelectionOption,
} from '@ecms/shared';
import { ModelApi } from '../../core/api/model-api.service';
import { Toast } from '../../core/feedback/toast.service';
import { I18N_PIPES, MoneyPipe } from '../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { dialogContext } from '../../core/ui/dialogs';
import { RecordPicker, type PickedRecord } from '../students/record-picker';
import { BillingApi } from './billing-api';
import { routeDismissThrough } from './dialog-guard';
import {
  buildPlanRequest, generalPlanWarning, keepsCurrentMonth, planPreview, previewFor, soleActiveEnrollment,
  type DiscountType, type EnrollmentChoice, type PlanFormValue, type PlanPreview,
} from './plan-preview';

export interface AssignPlanData {
  studentId: number;
  /** preselect an enrollment (null: «بدون — خطة عامة»); left out, the student's only active enrollment is preselected */
  enrollmentId?: number | null;
  /**
   * the due date of each enrollment's live charge for the current month (currentMonthDues of the account): what a new
   * monthly plan for that group leaves at its old price. Left out, any start after the 1st of the month counts.
   */
  currentMonthDues?: Readonly<Record<number, string>> | null;
}

const DISCOUNT_TYPES: SelectionOption[] = studentPlanModel.fields['discountType']?.options ?? [];
const DISCOUNT_REASONS: SelectionOption[] = studentPlanModel.fields['discountReason']?.options ?? [];
const KIND_OPTIONS: SelectionOption[] = installmentModel.fields['kind']?.options ?? [];

/**
 * تعيين خطة: plan template + start date + discount → server preview of the installments → confirm.
 * A monthly plan's preview lists its months up to the current one; later months are added as they start. The student's
 * only active enrollment is preselected; «بدون — خطة عامة» while they have a group warns that a general plan bills on top
 * of the group's, and a monthly plan whose start leaves the current month at its old price points to «تعديل الخطة».
 * Opened through PaymentDialogs; resolves true once a plan was assigned. Esc / backdrop / × are refused while a
 * request is in flight.
 */
@Component({
  selector: 'ecms-assign-plan-dialog',
  imports: [
    ReactiveFormsModule, TuiButton, TuiButtonLoading, TuiCalendar, TuiChevron, TuiDataList, TuiIcon, TuiInputDate, TuiInputNumber,
    TuiLabel, TuiNotification, TuiSelect, TuiSkeleton, TuiTextfield, TranslocoDirective, RecordPicker, ...I18N_PIPES,
  ],
  providers: [provideTranslocoScope('payments'), MoneyPipe],
  host: { '[attr.data-testid]': 'TID.assignPlan.dialog' },
  template: `
    <ng-container *transloco="let t">
      <header class="dlg-head">
        <h2 class="dlg-title">{{ t('payments.plan.title') }}</h2>
        <button tuiIconButton type="button" appearance="flat" size="s" iconStart="@tui.x" class="dlg-x"
                (click)="dismiss()" [disabled]="busy()">{{ t('common.close') }}</button>
      </header>

      <form [formGroup]="form" class="grid" (ngSubmit)="runPreview()">
        <ecms-record-picker class="wide" model="payment-plan" [fields]="['nameAr', 'nameEn', 'type', 'amount', 'installmentsCount']"
          [label]="t('payments.plan.plan')" [subtitle]="planSubtitle" [(value)]="plan" required />

        <tui-textfield tuiChevron [stringify]="enrollmentName">
          <label tuiLabel>{{ t('payments.plan.enrollment') }}</label>
          <input tuiSelect formControlName="enrollmentId" [attr.data-testid]="TID.assignPlan.enrollment" />
          <tui-data-list *tuiDropdown>
            <button tuiOption type="button" [value]="null">{{ t('payments.plan.noEnrollment') }}</button>
            @for (e of enrollments(); track e.id) { <button tuiOption type="button" [value]="e.id">{{ e.display }}</button> }
          </tui-data-list>
        </tui-textfield>

        <tui-textfield>
          <label tuiLabel>{{ t('payments.plan.startDate') }}</label>
          <input tuiInputDate formControlName="startDate" />
          <tui-calendar *tuiDropdown />
        </tui-textfield>

        <tui-textfield tuiChevron [stringify]="discountTypeName">
          <label tuiLabel>{{ t('payments.plan.discountType') }}</label>
          <input tuiSelect formControlName="discountType" />
          <tui-data-list *tuiDropdown>
            @for (o of discountTypes; track o.value) { <button tuiOption type="button" [value]="o.value">{{ o.label | l }}</button> }
          </tui-data-list>
        </tui-textfield>

        @if (discountType() !== 'none') {
          <tui-textfield>
            <label tuiLabel>{{ t('payments.plan.discountValue') }}</label>
            <input tuiInputNumber formControlName="discountValue" [min]="0" [max]="discountType() === 'percent' ? 100 : null"
                   [postfix]="discountType() === 'percent' ? ' %' : ' ' + t('payments.collect.egp')" />
          </tui-textfield>
          <tui-textfield tuiChevron [stringify]="discountReasonName">
            <label tuiLabel>{{ t('payments.plan.discountReason') }}</label>
            <input tuiSelect formControlName="discountReason" />
            <tui-data-list *tuiDropdown>
              <button tuiOption type="button" [value]="null">—</button>
              @for (o of discountReasons; track o.value) { <button tuiOption type="button" [value]="o.value">{{ o.label | l }}</button> }
            </tui-data-list>
          </tui-textfield>
        }
      </form>

      @if (generalWarning() || keepsMonth()) {
        <div class="warnings" aria-live="polite">
          @if (generalWarning()) {
            <div tuiNotification appearance="warning" size="s" icon="@tui.triangle-alert" [attr.data-testid]="TID.assignPlan.generalWarning">
              {{ t('payments.plan.generalWarning') }}
            </div>
          }
          @if (keepsMonth()) {
            <div tuiNotification appearance="info" size="s" icon="@tui.info" [attr.data-testid]="TID.assignPlan.keepsMonth">
              {{ t('payments.plan.keepsMonth') }}
            </div>
          }
        </div>
      }

      <section class="preview" aria-live="polite">
        @if (busy() && !preview()) {
          <div class="skel" aria-hidden="true">
            @for (i of [1, 2, 3, 4]; track i) { <span [tuiSkeleton]="true">— — — — — — — — — — — —</span> }
          </div>
        } @else if (preview(); as rows) {
          @if (rows.length) {
            <div class="table-wrap">
              <table class="ecms-table">
                <thead>
                  <tr>
                    <th class="num">{{ t('payments.plan.colSeq') }}</th><th>{{ t('payments.plan.colKind') }}</th><th>{{ t('payments.plan.colDue') }}</th>
                    <th class="end">{{ t('payments.plan.colAmount') }}</th><th class="end">{{ t('payments.plan.colDiscount') }}</th>
                    <th class="end">{{ t('payments.plan.colNet') }}</th>
                  </tr>
                </thead>
                <tbody>
                  @for (r of rows; track $index) {
                    <tr>
                      <td class="num muted">{{ r.seqNo | num }}</td>
                      <td>{{ kindLabel(r.kind) }} @if (r.periodMonth) { <small>· {{ r.periodMonth | appDate: 'month' }}</small> }</td>
                      <td class="num">{{ r.dueDate | appDate }}</td>
                      <td class="end num">{{ r.amount | money }}</td>
                      <td class="end num muted">{{ r.discountAmount | money }}</td>
                      <td class="end num strong">{{ r.amount - r.discountAmount | money }}</td>
                    </tr>
                  }
                </tbody>
                <tfoot>
                  <tr><td colspan="5">{{ t('payments.plan.total') }}</td><td class="end num strong">{{ previewTotal() | money }}</td></tr>
                </tfoot>
              </table>
            </div>
            @if (monthly()) { <p class="note">{{ t('payments.plan.monthsNote') }}</p> }
          } @else {
            <p class="placeholder"><tui-icon icon="@tui.info" />{{ t(monthly() ? 'payments.plan.previewEmptyMonthly' : 'payments.plan.previewEmpty') }}</p>
          }
        } @else {
          <p class="placeholder"><tui-icon icon="@tui.eye" />{{ t('payments.plan.previewHint') }}</p>
        }
      </section>

      <footer class="actions">
        <button tuiButton type="button" appearance="secondary" (click)="dismiss()" [disabled]="busy()">{{ t('common.cancel') }}</button>
        <button tuiButton type="button" appearance="secondary" iconStart="@tui.eye" (click)="runPreview()" [disabled]="!plan() || busy()">
          {{ t('payments.plan.preview') }}
        </button>
        <button tuiButton type="button" appearance="accent" iconStart="@tui.check" (click)="confirm()" [disabled]="!canConfirm()"
                [loading]="busy() && !!preview()">
          {{ t('payments.plan.confirm') }}
        </button>
      </footer>
    </ng-container>
  `,
  styles: `
    :host { display: block; }
    /* the shared dialog header recipe (styles/_taiga.scss «Dialogs»): title, and × in the corner like Taiga's own */
    .dlg-head { display: flex; align-items: center; gap: var(--ecms-space-3); margin-block-end: var(--ecms-space-5); padding-inline-end: 2.5rem; }
    .dlg-title { flex: 1; min-inline-size: 0; margin: 0; font: var(--tui-typography-heading-h5); font-weight: 600; letter-spacing: -0.01em; }
    .dlg-x { position: absolute; inset-block-start: 1rem; inset-inline-end: 1rem; }
    .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--ecms-space-3) var(--ecms-space-4); }
    .wide { grid-column: 1 / -1; }
    .warnings { display: flex; flex-direction: column; gap: var(--ecms-space-2); margin-block-start: var(--ecms-space-4); }
    .preview { margin-block-start: var(--ecms-space-5); }
    .skel { display: flex; flex-direction: column; gap: var(--ecms-space-2); span { display: block; border-radius: var(--ecms-radius-s); } }
    .placeholder { display: flex; align-items: flex-start; gap: var(--ecms-space-2); margin: 0; padding: var(--ecms-space-4);
      border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2); color: var(--ecms-text-2); font: var(--tui-typography-body-s);
      tui-icon { flex: none; font-size: 20px; color: var(--ecms-text-3); } }
    .table-wrap { overflow-x: auto; border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m); }
    .ecms-table { inline-size: 100%; border-collapse: collapse; font-size: 14px; }
    th { text-align: start; font-weight: 500; color: var(--ecms-text-2); background: var(--ecms-surface-2); padding: 10px 12px; white-space: nowrap; }
    td { padding: 10px 12px; border-block-start: 1px solid var(--ecms-border); white-space: nowrap; }
    tfoot td { font-weight: 600; background: var(--ecms-surface-2); }
    .end { text-align: end; }
    .num { font-variant-numeric: tabular-nums; }
    .strong { font-weight: 600; }
    .muted, small { color: var(--ecms-text-2); }
    .note { margin: var(--ecms-space-2) 0 0; color: var(--ecms-text-2); font: var(--tui-typography-body-s); }
    .actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: var(--ecms-space-2); margin-block-start: var(--ecms-space-5);
      padding-block-start: var(--ecms-space-4); border-block-start: 1px solid var(--ecms-border); }
    @media (max-width: 599.98px) {
      .grid { grid-template-columns: minmax(0, 1fr); }
      .actions > * { flex: 1 1 auto; }
      ::ng-deep tui-dialog:has(> ecms-assign-plan-dialog) {
        margin: var(--ecms-space-2) !important; max-inline-size: calc(100vw - var(--ecms-space-4)) !important;
        padding: var(--ecms-space-4) !important; border-radius: var(--ecms-radius-l) !important;
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AssignPlanDialog {
  private readonly ctx = dialogContext<AssignPlanData, boolean>();
  private readonly data = this.ctx.data;
  private billing = inject(BillingApi);
  private api = inject(ModelApi);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  private money = inject(MoneyPipe);
  protected readonly TID = TID;

  protected readonly discountTypes = DISCOUNT_TYPES;
  protected readonly discountReasons = DISCOUNT_REASONS;

  readonly plan = signal<PickedRecord | null>(null);
  readonly busy = signal(false);
  /** last server preview, tagged with the request it was generated for */
  private readonly previewed = signal<PlanPreview | null>(null);

  readonly form = new FormGroup({
    enrollmentId: new FormControl<number | null>(this.data.enrollmentId ?? null),
    /** 'YYYY-MM-DD' (tuiInputDate value transformer) */
    startDate: new FormControl<string | null>(cairoToday()),
    discountType: new FormControl<DiscountType>('none', { nonNullable: true }),
    discountValue: new FormControl<number | null>(null),
    discountReason: new FormControl<string | null>(null),
  });
  readonly discountType = toSignal(this.form.controls.discountType.valueChanges, { initialValue: 'none' as DiscountType });
  private readonly formValue = toSignal<PlanFormValue, PlanFormValue>(this.form.valueChanges.pipe(map(() => this.form.getRawValue())), {
    initialValue: this.form.getRawValue(),
  });

  /** what Confirm would send right now (plan picker + form) */
  readonly request = computed<AssignPlanRequest | null>(() => buildPlanRequest(this.plan()?.id, this.formValue(), cairoToday()));
  /** the preview, only while it still matches the current plan / start date / discount / group */
  readonly preview = computed(() => previewFor(this.previewed(), this.request()));
  /** Confirm assigns exactly what was previewed: changing anything requires a new preview */
  readonly canConfirm = computed(() => !this.busy() && this.preview() !== null);

  /** the student's active enrollments (a plan may be tied to one group); the only active one is preselected */
  readonly enrollments = toSignal(
    this.api
      .search<{ groupId: M2O | null; state: string }>('enrollment', {
        domain: { and: [['studentId', '=', this.data.studentId], ['state', 'in', ['active', 'waitlist']]] },
        fields: ['groupId', 'state'],
        limit: 50,
      })
      .pipe(
        map((r) => r.records.map((e): EnrollmentChoice => ({ id: e.id, display: e.groupId?.display ?? `#${e.id}`, state: String(e.state) }))),
        catchError(() => of([] as EnrollmentChoice[])),
        tap((list) => this.preselect(list)),
      ),
    { initialValue: [] as EnrollmentChoice[] },
  );

  readonly previewTotal = computed(() => round2((this.preview() ?? []).reduce((s, r) => s + r.amount - r.discountAmount, 0)));
  /** a monthly plan: the preview lists the months up to now, each later month is added when it starts */
  readonly monthly = computed(() => this.plan()?.['type'] === 'monthly');
  /** «بدون — خطة عامة» while the student has a group: the plan bills on top of the group's plan, it cancels nothing */
  readonly generalWarning = computed(() => generalPlanWarning(this.formValue().enrollmentId, this.enrollments()));
  /** a monthly plan for a group, starting after the current month's charge is due: that month keeps its old price */
  readonly keepsMonth = computed(() => keepsCurrentMonth(this.request(), this.monthly(), cairoToday(), this.data.currentMonthDues));

  protected readonly enrollmentName = (id: number | null): string =>
    id === null ? this.i18n.t('payments.plan.noEnrollment') : (this.enrollments().find((e) => e.id === id)?.display ?? `#${id}`);
  protected readonly discountTypeName = (v: string | null): string => this.optionLabel(DISCOUNT_TYPES, v);
  protected readonly discountReasonName = (v: string | null): string => (v ? this.optionLabel(DISCOUNT_REASONS, v) : '');

  constructor() {
    routeDismissThrough(this.ctx, () => this.dismiss());
  }

  /** Preselect the only active enrollment, unless the caller chose one (or none) or the user already picked. */
  private preselect(list: readonly EnrollmentChoice[]): void {
    const ctrl = this.form.controls.enrollmentId;
    if (this.data.enrollmentId !== undefined || ctrl.dirty || ctrl.value !== null) return;
    const id = soleActiveEnrollment(list);
    if (id !== null) ctrl.setValue(id);
  }

  protected planSubtitle = (r: PickedRecord): string | null => {
    const type = PLAN_TYPES.find((o) => o.value === r['type']);
    const parts = [type ? this.i18n.l(type.label) : null, r['amount'] != null ? this.money.transform(Number(r['amount'])) : null];
    return parts.filter(Boolean).join(' · ') || null;
  };

  protected kindLabel(kind: string): string {
    return this.optionLabel(KIND_OPTIONS, kind);
  }

  private optionLabel(options: SelectionOption[], value: string | null): string {
    const o = options.find((k) => k.value === value);
    return o ? this.i18n.l(o.label) : (value ?? '');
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
        this.ctx.close(true);
      },
      error: (e) => {
        this.busy.set(false);
        this.toast.error(e);
      },
    });
  }

  /** Cancel / × / Esc / backdrop — refused while a preview or the assignment is in flight. */
  dismiss() {
    if (!this.busy()) this.ctx.close(false);
  }
}
