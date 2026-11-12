import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { TuiButton, TuiDataList, TuiError, TuiIcon, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiChevron, TuiInputNumber, TuiSelect, TuiSkeleton } from '@taiga-ui/kit';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { map } from 'rxjs';
import { PAY_STATUS, TID, studentPlanModel, type PlanEditRequest, type PlanEditTerms, type SelectionOption } from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { AppDatePipe, I18N_PIPES } from '../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { dialogContext } from '../../core/ui/dialogs';
import { StatusBadge } from '../../shared/ui/status-badge';
import { BillingApi } from './billing-api';
import { routeDismissThrough } from './dialog-guard';
import {
  buildPlanEditRequest, creditMoved, editChangesNothing, planEditError, planEditFormOf, planEditPreview, planEditPreviewFor, planEditRows,
  type PlanEditFormValue, type PlanEditPreview,
} from './plan-edit';
import type { DiscountType } from './plan-preview';

export interface EditPlanData {
  /** the student plan (StudentAccount.plans[n].id): active and monthly */
  studentPlanId: number;
  /** the card's title (the plan's name, else its type) and its group, shown under the dialog title */
  planName: string | null;
  groupName: string | null;
  /** the plan's current terms (planTermsOf of the card): the form's first value */
  terms: PlanEditTerms;
  /** student-plan:update: the monthly price may change (the API refuses it otherwise); else the discount only */
  canChangePrice: boolean;
}

const DISCOUNT_TYPES: SelectionOption[] = studentPlanModel.fields['discountType']?.options ?? [];
const DISCOUNT_REASONS: SelectionOption[] = studentPlanModel.fields['discountReason']?.options ?? [];

/**
 * «تعديل الخطة»: a new monthly price / discount for an ACTIVE MONTHLY student plan, from the current month. «معاينة» asks
 * the server for a dry run (POST /api/student-plans/:id/edit/preview): the months re-priced (before → after), the money
 * that goes back to credit, the platform (LMS) access that follows. «تأكيد التعديل» sends exactly what was previewed
 * (any change to the form asks for a new preview, like «تعيين خطة»). Opened through PaymentDialogs.editPlan; resolves
 * true once the plan was edited. Esc / backdrop / × are refused while a request is in flight.
 */
@Component({
  selector: 'ecms-edit-plan-dialog',
  imports: [
    ReactiveFormsModule, TuiButton, TuiButtonLoading, TuiChevron, TuiDataList, TuiError, TuiIcon, TuiInput, TuiInputNumber, TuiLabel,
    TuiSelect, TuiSkeleton, TuiTextfield, TranslocoDirective, StatusBadge, ...I18N_PIPES,
  ],
  providers: [provideTranslocoScope('payments'), AppDatePipe],
  template: `
    <ng-container *transloco="let t">
      <div [attr.data-testid]="TID.planEdit.dialog">
        <header class="dlg-head">
          <div class="dlg-titles">
            <h2 class="dlg-title">{{ t('payments.planEdit.title') }}</h2>
            @if (subtitle()) { <p class="dlg-sub"><bdi>{{ subtitle() }}</bdi></p> }
          </div>
          <button tuiIconButton type="button" appearance="flat" size="s" iconStart="@tui.x" class="dlg-x"
                  (click)="dismiss()" [disabled]="busy()">{{ t('common.close') }}</button>
        </header>

        <p class="intro"><tui-icon icon="@tui.info" />{{ t('payments.planEdit.intro') }}</p>

        <form [formGroup]="form" class="grid" (ngSubmit)="runPreview()">
          <tui-textfield>
            <label tuiLabel>{{ t('payments.planEdit.amount') }}</label>
            <input tuiInputNumber formControlName="amount" [min]="0" [postfix]="' ' + t('payments.collect.egp')"
                   [readOnly]="!data.canChangePrice" [attr.data-testid]="TID.planEdit.amount" />
          </tui-textfield>
          @if (!data.canChangePrice) { <p class="hint wide">{{ t('payments.planEdit.priceLocked') }}</p> }

          <tui-textfield tuiChevron [stringify]="discountTypeName">
            <label tuiLabel>{{ t('payments.plan.discountType') }}</label>
            <input tuiSelect formControlName="discountType" />
            <tui-data-list *tuiDropdown>
              @for (o of discountTypes; track o.value) { <button tuiOption type="button" [value]="o.value">{{ o.label | l }}</button> }
            </tui-data-list>
          </tui-textfield>

          @if (discountType() !== 'none') {
            <div class="field">
              <tui-textfield>
                <label tuiLabel>{{ t('payments.plan.discountValue') }}</label>
                <input tuiInputNumber formControlName="discountValue" [min]="0" [max]="discountType() === 'percent' ? 100 : null"
                       [postfix]="discountType() === 'percent' ? ' %' : ' ' + t('payments.collect.egp')"
                       [attr.data-testid]="TID.planEdit.discountValue" />
              </tui-textfield>
              <tui-error [error]="formError() === 'fixed' ? t('payments.planEdit.errFixed') : formError() === 'percent' ? t('payments.planEdit.errPercent') : null" />
            </div>
            <tui-textfield tuiChevron [stringify]="discountReasonName">
              <label tuiLabel>{{ t('payments.plan.discountReason') }}</label>
              <input tuiSelect formControlName="discountReason" />
              <tui-data-list *tuiDropdown>
                <button tuiOption type="button" [value]="null">—</button>
                @for (o of discountReasons; track o.value) { <button tuiOption type="button" [value]="o.value">{{ o.label | l }}</button> }
              </tui-data-list>
            </tui-textfield>
            <tui-textfield class="wide">
              <label tuiLabel>{{ t('payments.planEdit.discountNote') }}</label>
              <input tuiInput formControlName="discountNote" autocomplete="off" maxlength="500" />
            </tui-textfield>
          }
        </form>

        <section class="preview" aria-live="polite">
          @if (busy() && !preview()) {
            <div class="skel" aria-hidden="true">
              @for (i of [1, 2, 3]; track i) { <span [tuiSkeleton]="true">— — — — — — — — — — — —</span> }
            </div>
          } @else if (preview(); as res) {
            @if (nothing()) {
              <p class="placeholder" [attr.data-testid]="TID.planEdit.empty"><tui-icon icon="@tui.circle-check" />{{ t('payments.planEdit.nothing') }}</p>
            } @else if (rows().length) {
              <div class="table-wrap">
                <table class="ecms-table" [attr.data-testid]="TID.planEdit.table">
                  <thead>
                    <tr>
                      <th>{{ t('payments.planEdit.colMonth') }}</th><th>{{ t('payments.planEdit.colGroup') }}</th>
                      <th class="end">{{ t('payments.planEdit.colAmount') }}</th><th class="end">{{ t('payments.planEdit.colDiscount') }}</th>
                      <th class="end">{{ t('payments.planEdit.colPaid') }}</th><th class="end">{{ t('payments.planEdit.colRemaining') }}</th>
                      <th>{{ t('payments.planEdit.colStatus') }}</th>
                    </tr>
                  </thead>
                  <tbody>
                    @for (r of rows(); track r.installmentId) {
                      <tr [attr.data-testid]="TID.planEdit.row(r.installmentId)">
                        <td>{{ r.periodMonth | appDate: 'month' }}</td>
                        <td class="muted">@if (r.groupName) { <bdi>{{ r.groupName }}</bdi> } @else { — }</td>
                        <td class="end num">
                          @if (r.amount.before !== r.amount.after) { <span class="was">{{ r.amount.before | money }}</span><span class="to" aria-hidden="true"></span> }
                          <span class="strong">{{ r.amount.after | money }}</span>
                        </td>
                        <td class="end num">
                          @if (r.discount.before !== r.discount.after) { <span class="was">{{ r.discount.before | money }}</span><span class="to" aria-hidden="true"></span> }
                          <span>{{ r.discount.after | money }}</span>
                        </td>
                        <td class="end num">
                          @if (r.paid.before !== r.paid.after) { <span class="was">{{ r.paid.before | money }}</span><span class="to" aria-hidden="true"></span> }
                          <span>{{ r.paid.after | money }}</span>
                        </td>
                        <td class="end num strong">{{ r.residual | money }}</td>
                        <td><ecms-status-badge [value]="r.status" [options]="PAY_STATUS" /></td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            } @else {
              <p class="placeholder" [attr.data-testid]="TID.planEdit.empty"><tui-icon icon="@tui.info" />{{ t('payments.planEdit.empty') }}</p>
            }

            @if (showCredit()) {
              <dl class="credit" [attr.data-testid]="TID.planEdit.credit">
                @if (res.released > 0) {
                  <div><dt>{{ t('payments.planEdit.released') }}</dt><dd class="num ok">+ {{ res.released | money }}</dd></div>
                }
                <div>
                  <dt>{{ t('payments.planEdit.credit') }}</dt>
                  <dd class="num"><span class="was">{{ res.creditBefore | money }}</span><span class="to" aria-hidden="true"></span><span class="strong">{{ res.creditAfter | money }}</span></dd>
                </div>
              </dl>
            }

            @if (res.lms.settled.length || res.lms.unsettled.length) {
              <ul class="lms" [attr.data-testid]="TID.planEdit.lms">
                @if (res.lms.settled.length) {
                  <li class="ok"><tui-icon icon="@tui.circle-check" />{{ t('payments.planEdit.lmsSettled', { months: months(res.lms.settled) }) }}</li>
                }
                @if (res.lms.unsettled.length) {
                  <li class="warn"><tui-icon icon="@tui.triangle-alert" />{{ t('payments.planEdit.lmsUnsettled', { months: months(res.lms.unsettled) }) }}</li>
                }
              </ul>
            }
          } @else {
            <p class="placeholder"><tui-icon icon="@tui.eye" />{{ t('payments.planEdit.previewHint') }}</p>
          }
        </section>

        <footer class="actions">
          <button tuiButton type="button" appearance="secondary" (click)="dismiss()" [disabled]="busy()">{{ t('common.cancel') }}</button>
          <button tuiButton type="button" appearance="secondary" iconStart="@tui.eye" (click)="runPreview()" [disabled]="!request() || busy()"
                  [attr.data-testid]="TID.planEdit.preview">
            {{ t('payments.planEdit.preview') }}
          </button>
          <button tuiButton type="button" appearance="accent" iconStart="@tui.check" (click)="confirm()" [disabled]="!canConfirm()"
                  [loading]="busy() && !!preview()" [attr.data-testid]="TID.planEdit.confirm">
            {{ t('payments.planEdit.confirm') }}
          </button>
        </footer>
      </div>
    </ng-container>
  `,
  styles: `
    :host { display: block; }
    /* the shared dialog header recipe (styles/_taiga.scss «Dialogs»), as the assign-plan dialog */
    .dlg-head { display: flex; align-items: center; gap: var(--ecms-space-3); margin-block-end: var(--ecms-space-4); padding-inline-end: 2.5rem; }
    .dlg-titles { flex: 1; min-inline-size: 0; }
    .dlg-title { margin: 0; font: var(--tui-typography-heading-h5); font-weight: 600; letter-spacing: -0.01em; }
    .dlg-sub { margin: 0; color: var(--ecms-text-2); font: var(--tui-typography-body-s); overflow-wrap: anywhere; }
    .dlg-x { position: absolute; inset-block-start: 1rem; inset-inline-end: 1rem; }
    .intro { display: flex; align-items: flex-start; gap: var(--ecms-space-2); margin: 0 0 var(--ecms-space-4); color: var(--ecms-text-2);
      font: var(--tui-typography-body-s); tui-icon { flex: none; font-size: 18px; color: var(--ecms-text-3); } }
    .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--ecms-space-3) var(--ecms-space-4); align-items: start; }
    .wide { grid-column: 1 / -1; }
    .hint { margin: -0.25rem 0 0; font-size: 0.8125rem; color: var(--tui-text-secondary); }
    .field { display: flex; flex-direction: column; gap: var(--ecms-space-1); min-inline-size: 0; }
    .preview { margin-block-start: var(--ecms-space-5); display: flex; flex-direction: column; gap: var(--ecms-space-3); }
    .skel { display: flex; flex-direction: column; gap: var(--ecms-space-2); span { display: block; border-radius: var(--ecms-radius-s); } }
    .placeholder { display: flex; align-items: flex-start; gap: var(--ecms-space-2); margin: 0; padding: var(--ecms-space-4);
      border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2); color: var(--ecms-text-2); font: var(--tui-typography-body-s);
      tui-icon { flex: none; font-size: 20px; color: var(--ecms-text-3); } }
    .table-wrap { overflow-x: auto; border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m); }
    .ecms-table { inline-size: 100%; border-collapse: collapse; font-size: 14px; }
    th { text-align: start; font-weight: 500; color: var(--ecms-text-2); background: var(--ecms-surface-2); padding: 10px 12px; white-space: nowrap; }
    td { padding: 10px 12px; border-block-start: 1px solid var(--ecms-border); white-space: nowrap; }
    .end { text-align: end; }
    .num { font-variant-numeric: tabular-nums; }
    .strong { font-weight: 600; }
    .muted { color: var(--ecms-text-2); }
    .ok { color: var(--ecms-ok); }
    /* before → after: the old value muted and struck, an arrow that points to the new one in either direction */
    .was { color: var(--ecms-text-3); text-decoration: line-through; }
    .to::before { content: '→'; margin-inline: 6px; color: var(--ecms-text-3); }
    :host-context([dir='rtl']) .to::before { content: '←'; }
    .credit { display: flex; flex-direction: column; gap: 6px; margin: 0; padding: var(--ecms-space-3) var(--ecms-space-4);
      border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2); font: var(--tui-typography-body-s);
      div { display: flex; justify-content: space-between; gap: var(--ecms-space-3); }
      dt { color: var(--ecms-text-2); }
      dd { margin: 0; } }
    .lms { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--ecms-space-2); font: var(--tui-typography-body-s);
      li { display: flex; align-items: flex-start; gap: var(--ecms-space-2); }
      tui-icon { flex: none; font-size: 18px; }
      .warn { color: var(--ecms-warn); } }
    .actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: var(--ecms-space-2); margin-block-start: var(--ecms-space-5);
      padding-block-start: var(--ecms-space-4); border-block-start: 1px solid var(--ecms-border); }
    @media (max-width: 599.98px) {
      .grid { grid-template-columns: minmax(0, 1fr); }
      .actions > * { flex: 1 1 auto; }
      ::ng-deep tui-dialog:has(> ecms-edit-plan-dialog) {
        margin: var(--ecms-space-2) !important; max-inline-size: calc(100vw - var(--ecms-space-4)) !important;
        padding: var(--ecms-space-4) !important; border-radius: var(--ecms-radius-l) !important;
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EditPlanDialog {
  private readonly ctx = dialogContext<EditPlanData, boolean>();
  protected readonly data = this.ctx.data;
  private billing = inject(BillingApi);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  private date = inject(AppDatePipe);

  protected readonly TID = TID;
  protected readonly PAY_STATUS = PAY_STATUS;
  protected readonly discountTypes = DISCOUNT_TYPES;
  protected readonly discountReasons = DISCOUNT_REASONS;

  readonly busy = signal(false);
  /** last server preview, tagged with the request it was generated for */
  private readonly previewed = signal<PlanEditPreview | null>(null);

  private readonly initial = planEditFormOf(this.data.terms);
  readonly form = new FormGroup({
    amount: new FormControl<number | null>(this.initial.amount),
    discountType: new FormControl<DiscountType>(this.initial.discountType, { nonNullable: true }),
    discountValue: new FormControl<number | null>(this.initial.discountValue),
    discountReason: new FormControl<string | null>(this.initial.discountReason),
    discountNote: new FormControl<string | null>(this.initial.discountNote),
  });
  readonly discountType = toSignal(this.form.controls.discountType.valueChanges, { initialValue: this.initial.discountType });
  private readonly formValue = toSignal<PlanEditFormValue, PlanEditFormValue>(
    this.form.valueChanges.pipe(map(() => this.form.getRawValue())),
    { initialValue: this.form.getRawValue() },
  );

  readonly formError = computed(() => planEditError(this.formValue()));
  /** what Confirm would send right now */
  readonly request = computed<PlanEditRequest | null>(() => buildPlanEditRequest(this.formValue()));
  /** the preview, only while it still matches the form */
  readonly preview = computed(() => planEditPreviewFor(this.previewed(), this.request()));
  readonly rows = computed(() => {
    const p = this.preview();
    return p ? planEditRows(p) : [];
  });
  /** the terms stay as they are and no month changes: nothing to confirm */
  readonly nothing = computed(() => {
    const p = this.preview();
    return !!p && editChangesNothing(p);
  });
  readonly showCredit = computed(() => {
    const p = this.preview();
    return !!p && creditMoved(p);
  });
  /** Confirm edits exactly what was previewed: changing anything requires a new preview */
  readonly canConfirm = computed(() => !this.busy() && this.preview() !== null && !this.nothing());

  readonly subtitle = computed(() => [this.data.planName, this.data.groupName].filter(Boolean).join(' · '));

  protected readonly discountTypeName = (v: string | null): string => this.optionLabel(DISCOUNT_TYPES, v);
  protected readonly discountReasonName = (v: string | null): string => (v ? this.optionLabel(DISCOUNT_REASONS, v) : '');

  constructor() {
    routeDismissThrough(this.ctx, () => this.dismiss());
  }

  private optionLabel(options: SelectionOption[], value: string | null): string {
    const o = options.find((k) => k.value === value);
    return o ? this.i18n.l(o.label) : (value ?? '');
  }

  /** «نوفمبر 2026، ديسمبر 2026» */
  protected months(list: readonly string[]): string {
    return list.map((m) => this.date.transform(m, 'month')).join(this.i18n.lang() === 'ar' ? '، ' : ', ');
  }

  runPreview() {
    const req = this.request();
    if (!req || this.busy()) return;
    this.busy.set(true);
    this.billing.previewPlanEdit(this.data.studentPlanId, req).subscribe({
      next: (result) => {
        // tagged with its request: if the form changed while it loaded, it is never shown as current
        this.previewed.set(planEditPreview(req, result));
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
    this.billing.editPlan(this.data.studentPlanId, req).subscribe({
      next: () => {
        this.busy.set(false);
        this.toast.success(this.i18n.t('payments.planEdit.done'));
        this.ctx.close(true);
      },
      error: (e) => {
        this.busy.set(false);
        this.toast.error(e);
      },
    });
  }

  /** Cancel / × / Esc / backdrop — refused while a preview or the edit is in flight. */
  dismiss() {
    if (!this.busy()) this.ctx.close(false);
  }
}
