import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { TuiButton, TuiError, TuiIcon, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiTextarea } from '@taiga-ui/kit';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import type { SaasAdminOrderAction, SaasAdminOrderActionResponse, SaasOrderAdminDto } from '@ecms/shared';
import { Toast } from '../../../core/feedback/toast.service';
import { I18nService } from '../../../core/i18n/i18n.service';
import { dialogContext } from '../../../core/ui/dialogs';
import { SaasMoneyPipe } from '../../subscription/billing-money';
import { ADMIN_TID } from '../admin-tid';
import { PLATFORM_SCOPE } from '../platform-api';
import { BillingApi } from './billing-api';
import { billingAdminErrorKey } from './billing-view';
import { BILLING_REASON_MAX } from './invoice-action.dialog';

export interface OrderActionData {
  action: SaasAdminOrderAction;
  order: SaasOrderAdminDto;
}

/**
 * One console action on an ORDER (cart payments, W2; POST API.platform.billing.orderAction; `saas-invoice:manage`): what
 * it does, and the required reason «سبب الإجراء» (platform_audit and the subscription's timeline). «تطبيق دفعة متأخرة»
 * says plainly that the money will extend the subscription. Sends the request itself (busy while Odoo answers) and
 * closes with the detail the API answered; a refusal stays in the dialog in the console's words.
 */
@Component({
  selector: 'ecms-order-action-dialog',
  imports: [ReactiveFormsModule, TranslocoPipe, TuiButton, TuiButtonLoading, TuiError, TuiIcon, TuiLabel, TuiTextarea, TuiTextfield, SaasMoneyPipe],
  providers: [PLATFORM_SCOPE],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form class="dialog-form" [formGroup]="form" (ngSubmit)="submit()" novalidate>
      <p class="lead">
        {{ 'platform.billing.orders.actions.' + d.action + 'Hint' | transloco }}
        <bdi dir="ltr" class="num">{{ d.order.number }}</bdi> · <bdi>{{ d.order.tenantName }}</bdi>
      </p>
      @if (d.action === 'apply-late-payment') {
        <div class="notice warn"><tui-icon icon="@tui.hand-coins" />
          <span>{{ 'platform.billing.orders.actions.lateNote' | transloco: { amount: (d.order.amountGross | saasMoney) } }}</span></div>
      }
      @if (d.action === 'cancel' || d.action === 'reset-payment') {
        <div class="notice info"><tui-icon icon="@tui.info" /><span>{{ 'platform.billing.orders.actions.fawryFirst' | transloco }}</span></div>
      }
      <div class="field">
        <tui-textfield>
          <label tuiLabel [attr.for]="reasonId">{{ 'platform.billing.fields.reason' | transloco }}<span class="req" aria-hidden="true">*</span></label>
          <textarea tuiTextarea formControlName="reason" [id]="reasonId" [min]="2" [max]="5" [attr.maxlength]="reasonMax" dir="auto" [attr.data-testid]="TID.invoiceReason"></textarea>
        </tui-textfield>
        @if (form.controls.reason.touched && form.controls.reason.invalid) { <tui-error [error]="'platform.billing.fields.reasonRequired' | transloco" /> }
      </div>
      @if (refusal(); as r) {
        <div class="notice bad" role="alert"><tui-icon icon="@tui.circle-alert" /><span>{{ r }}</span></div>
      }
      <div class="dialog-actions">
        <button tuiButton type="button" appearance="secondary" (click)="ctx.dismiss()" [disabled]="busy()">{{ 'common.cancel' | transloco }}</button>
        <button tuiButton type="submit" [appearance]="danger ? 'primary-destructive' : 'accent'" [loading]="busy()" [attr.data-testid]="TID.invoiceSubmit">
          {{ 'platform.billing.orders.actions.' + d.action | transloco }}
        </button>
      </div>
    </form>
  `,
  styles: `
    .lead { margin: 0; color: var(--ecms-text-2); line-height: 1.6; }
    .num { font-variant-numeric: tabular-nums; color: var(--ecms-text); font-weight: 500; }
    .req { color: var(--ecms-text-3); margin-inline-start: 2px; }
    .dialog-actions { margin-block-start: 0; }
  `,
})
export class OrderActionDialog {
  protected readonly TID = ADMIN_TID;
  protected readonly ctx = dialogContext<OrderActionData, SaasAdminOrderActionResponse>();
  protected readonly d = this.ctx.data;
  private api = inject(BillingApi);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  /** the reason field's id (its label's `for`) */
  protected readonly reasonId = `order-reason-${Math.random().toString(36).slice(2, 9)}`;
  protected readonly reasonMax = BILLING_REASON_MAX;
  protected readonly danger = this.d.action === 'cancel' || this.d.action === 'reset-payment';
  protected readonly busy = signal(false);
  protected readonly refusal = signal<string | null>(null);

  readonly form = inject(NonNullableFormBuilder).group({
    reason: ['', [Validators.required, Validators.maxLength(BILLING_REASON_MAX)]],
  });

  async submit(): Promise<void> {
    if (this.busy()) return;
    const reason = this.form.controls.reason.value.trim();
    if (!reason) {
      this.form.controls.reason.setErrors({ required: true });
      this.form.markAllAsTouched();
      return;
    }
    this.busy.set(true);
    this.ctx.busy(true);
    this.refusal.set(null);
    try {
      const r = await firstValueFrom(this.api.orderAction(this.d.order.id, this.d.action, { reason }));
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
