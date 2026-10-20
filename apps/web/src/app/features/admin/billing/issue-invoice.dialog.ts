import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { TuiButton, TuiCalendar, TuiDropdown, TuiError, TuiIcon, TuiLabel, TuiRadio, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiInputDate, TuiTextarea } from '@taiga-ui/kit';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import type { SaasAdminIssueInvoiceRequest, SaasAdminIssueResponse, SaasPeriod } from '@ecms/shared';
import { Toast } from '../../../core/feedback/toast.service';
import { I18nService } from '../../../core/i18n/i18n.service';
import { dialogContext } from '../../../core/ui/dialogs';
import { ADMIN_TID } from '../admin-tid';
import { PLATFORM_SCOPE } from '../platform-api';
import { BillingApi } from './billing-api';
import { billingAdminErrorKey } from './billing-view';
import { BILLING_REASON_MAX } from './invoice-action.dialog';

export interface IssueInvoiceData {
  tenantId: number;
  centerName: string;
}

const KINDS = ['initial', 'reactivation', 'manual'] as const;

/**
 * «إصدار فاتورة» for a center (POST API.platform.billing.issue; `saas-invoice:manage`; docs/BILLING.md §5): the kind (first
 * period after founding → paid, a reactivation, a manual invoice), the period, an optional first day (default: the
 * kind's rule) and the required reason. The same refusals as a checkout (free plan, the test allowlist, billing off)
 * stay in the dialog. Resolves the API's answer (the new invoice's detail — in cart mode the new ORDER's: no invoice
 * exists before the payment, W2).
 */
@Component({
  selector: 'ecms-issue-invoice-dialog',
  imports: [ReactiveFormsModule, TranslocoPipe, TuiButton, TuiButtonLoading, TuiCalendar, TuiDropdown, TuiError, TuiIcon, TuiInputDate, TuiLabel, TuiRadio,
    TuiTextarea, TuiTextfield],
  providers: [PLATFORM_SCOPE],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form class="dialog-form" [formGroup]="form" (ngSubmit)="submit()" novalidate>
      <p class="lead">{{ 'platform.billing.issue.hint' | transloco }} <bdi class="center">{{ d.centerName }}</bdi></p>
      <fieldset class="group">
        <legend class="field-label">{{ 'platform.billing.issue.kind' | transloco }}</legend>
        @for (k of kinds; track k) {
          <label class="opt"><input tuiRadio type="radio" formControlName="kind" [value]="k" />
            <span><span class="o-title">{{ 'platform.billing.kinds.' + k | transloco }}</span><span class="o-hint">{{ 'platform.billing.issue.kindHints.' + k | transloco }}</span></span></label>
        }
      </fieldset>
      <fieldset class="group">
        <legend class="field-label">{{ 'platform.billing.issue.period' | transloco }}</legend>
        <div class="row">
          @for (p of periods; track p) {
            <label class="opt inline"><input tuiRadio type="radio" formControlName="period" [value]="p" /><span>{{ 'platform.subscription.period.' + p | transloco }}</span></label>
          }
        </div>
      </fieldset>
      <div class="field">
        <tui-textfield>
          <label tuiLabel>{{ 'platform.billing.issue.periodStart' | transloco }}</label>
          <input tuiInputDate formControlName="periodStart" />
          <tui-calendar *tuiDropdown />
        </tui-textfield>
        <small class="field-hint">{{ 'platform.billing.issue.periodStartHint' | transloco }}</small>
      </div>
      <div class="field">
        <tui-textfield>
          <label tuiLabel [attr.for]="reasonId">{{ 'platform.billing.fields.reason' | transloco }}<span class="req" aria-hidden="true">*</span></label>
          <textarea tuiTextarea formControlName="reason" [id]="reasonId" [min]="2" [max]="5" [attr.maxlength]="reasonMax" dir="auto" [attr.data-testid]="TID.invoiceReason"></textarea>
        </tui-textfield>
        @if (form.controls.reason.touched && form.controls.reason.invalid) { <tui-error [error]="'platform.billing.fields.reasonRequired' | transloco" /> }
      </div>
      @if (refusal(); as r) { <div class="notice bad" role="alert"><tui-icon icon="@tui.circle-alert" /><span>{{ r }}</span></div> }
      <div class="dialog-actions">
        <button tuiButton type="button" appearance="secondary" (click)="ctx.dismiss()" [disabled]="busy()">{{ 'common.cancel' | transloco }}</button>
        <button tuiButton type="submit" appearance="accent" iconStart="@tui.receipt-text" [loading]="busy()" [attr.data-testid]="TID.invoiceSubmit">
          {{ 'platform.billing.issue.submit' | transloco }}
        </button>
      </div>
    </form>
  `,
  styles: `
    .lead { margin: 0; color: var(--ecms-text-2); line-height: 1.6; }
    .center { color: var(--ecms-text); font-weight: 500; }
    .group { border: 0; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--ecms-space-2); min-inline-size: 0; }
    .row { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); }
    .opt { display: flex; align-items: flex-start; gap: var(--ecms-space-2); cursor: pointer; padding: 6px 0; }
    .opt.inline { padding-inline-end: var(--ecms-space-4); align-items: center; min-block-size: 44px; }
    .opt > span { display: flex; flex-direction: column; gap: 2px; }
    .o-title { font-weight: 500; }
    .o-hint { color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    .req { color: var(--ecms-text-3); margin-inline-start: 2px; }
    .dialog-actions { margin-block-start: 0; }
  `,
})
export class IssueInvoiceDialog {
  protected readonly TID = ADMIN_TID;
  protected readonly ctx = dialogContext<IssueInvoiceData, SaasAdminIssueResponse>();
  protected readonly d = this.ctx.data;
  protected readonly kinds = KINDS;
  protected readonly periods: readonly SaasPeriod[] = ['month', 'year'];
  /** the reason field's id (its label's `for`) */
  protected readonly reasonId = `issue-reason-${Math.random().toString(36).slice(2, 9)}`;
  protected readonly reasonMax = BILLING_REASON_MAX;
  private api = inject(BillingApi);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  protected readonly busy = signal(false);
  protected readonly refusal = signal<string | null>(null);

  readonly form = inject(NonNullableFormBuilder).group({
    kind: ['initial' as (typeof KINDS)[number]],
    period: ['month' as SaasPeriod],
    periodStart: [null as string | null],
    reason: ['', [Validators.required, Validators.maxLength(BILLING_REASON_MAX)]],
  });

  async submit(): Promise<void> {
    if (this.busy()) return;
    const v = this.form.getRawValue();
    const reason = v.reason.trim();
    if (!reason) {
      this.form.controls.reason.setErrors({ required: true });
      this.form.markAllAsTouched();
      return;
    }
    this.busy.set(true);
    this.ctx.busy(true);
    this.refusal.set(null);
    try {
      const body: SaasAdminIssueInvoiceRequest = { kind: v.kind, period: v.period, periodStart: v.periodStart || null, reason };
      const r = await firstValueFrom(this.api.issue(this.d.tenantId, body));
      this.ctx.busy(false);
      this.ctx.close(r);
    } catch (e) {
      const key = billingAdminErrorKey(e);
      this.refusal.set(key ? this.i18n.t(key) : this.toast.message(e));
    } finally {
      this.busy.set(false);
      this.ctx.busy(false);
    }
  }
}
