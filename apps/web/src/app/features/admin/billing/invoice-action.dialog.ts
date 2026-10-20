import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { TuiButton, TuiError, TuiIcon, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiInputNumber, TuiTextarea } from '@taiga-ui/kit';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import type { SaasAdminInvoiceAction, SaasAdminInvoiceActionResponse, SaasInvoiceAdminDto } from '@ecms/shared';
import { Toast } from '../../../core/feedback/toast.service';
import { I18nService } from '../../../core/i18n/i18n.service';
import { dialogContext } from '../../../core/ui/dialogs';
import { SaasMoneyPipe } from '../../subscription/billing-money';
import { ADMIN_TID } from '../admin-tid';
import { PLATFORM_SCOPE } from '../platform-api';
import { BillingApi } from './billing-api';
import { billingAdminErrorKey, creditAmountError, creditCapped, creditCeiling, invoiceActionDanger } from './billing-view';

export interface InvoiceActionData {
  action: SaasAdminInvoiceAction;
  invoice: SaasInvoiceAdminDto;
  /** Σ the invoice's payments (the detail's): money received caps a credit on an open invoice at the residual */
  received?: number;
}

export const BILLING_REASON_MAX = 500;

/**
 * One console action on an invoice (POST API.platform.billing.invoiceAction; `saas-invoice:manage`): what it does, the
 * required reason «سبب الإجراء» (platform_audit and the subscription's timeline) and, for «إشعار دائن», the gross
 * amount (empty = everything not credited yet; once money was received on an open invoice, at most — and by default —
 * the residual). «إغلاق محليًا» (close-missing) says what the check does (a read of Odoo only) and what closing changes.
 * Sends the request itself (busy while Odoo answers) and closes with the detail the API answered; a refusal stays in
 * the dialog in the console's words.
 */
@Component({
  selector: 'ecms-invoice-action-dialog',
  imports: [ReactiveFormsModule, TranslocoPipe, TuiButton, TuiButtonLoading, TuiError, TuiIcon, TuiInputNumber, TuiLabel, TuiTextarea, TuiTextfield, SaasMoneyPipe],
  providers: [PLATFORM_SCOPE],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form class="dialog-form" [formGroup]="form" (ngSubmit)="submit()" novalidate>
      <p class="lead">
        {{ 'platform.billing.actions.' + d.action + 'Hint' | transloco }}
        <bdi dir="ltr" class="num">{{ d.invoice.number }}</bdi> · <bdi>{{ d.invoice.tenantName }}</bdi>
      </p>
      @if (d.action === 'close-missing') {
        <div class="notice warn" [attr.data-testid]="TID.invoiceCloseNote"><tui-icon icon="@tui.shield-check" /><span>{{ 'platform.billing.actions.close-missingCheck' | transloco }}</span></div>
      }
      @if (d.action === 'credit') {
        <div class="field">
          <tui-textfield>
            <label tuiLabel>{{ 'platform.billing.fields.amount' | transloco }}</label>
            <input tuiInputNumber formControlName="amount" [min]="0" [max]="ceiling" [postfix]="' ' + ('platform.billing.currency' | transloco)"
                   [attr.data-testid]="TID.invoiceAmount" />
          </tui-textfield>
          @if (amountError(); as e) { <tui-error [error]="'platform.billing.fields.amountErrors.' + (e === 'ceiling' && capped ? 'residual' : e) | transloco" /> }
          @else {
            <small class="field-hint" [attr.data-capped]="capped || null">
              {{ 'platform.billing.fields.' + (capped ? 'amountHintResidual' : 'amountHint') | transloco: { max: (ceiling | saasMoney) } }}
            </small>
          }
        </div>
        @if (d.invoice.state === 'paid') {
          <div class="notice warn"><tui-icon icon="@tui.hand-coins" /><span>{{ 'platform.billing.actions.creditPaidNote' | transloco }}</span></div>
        }
      }
      <div class="field">
        <tui-textfield>
          <label tuiLabel [attr.for]="reasonId">{{ 'platform.billing.fields.reason' | transloco }}<span class="req" aria-hidden="true">*</span></label>
          <textarea tuiTextarea formControlName="reason" [id]="reasonId" [min]="2" [max]="5" [attr.maxlength]="reasonMax" dir="auto" [attr.data-testid]="TID.invoiceReason"></textarea>
        </tui-textfield>
        @if (form.controls.reason.touched && form.controls.reason.invalid) { <tui-error [error]="'platform.billing.fields.reasonRequired' | transloco" /> }
      </div>
      @if (refusal(); as r) {
        <div class="notice bad" role="alert" [attr.data-testid]="TID.invoiceRefusal"><tui-icon icon="@tui.circle-alert" /><span>{{ r }}</span></div>
      }
      <div class="dialog-actions">
        <button tuiButton type="button" appearance="secondary" (click)="ctx.dismiss()" [disabled]="busy()">{{ 'common.cancel' | transloco }}</button>
        <button tuiButton type="submit" [appearance]="danger ? 'primary-destructive' : 'accent'" [loading]="busy()" [attr.data-testid]="TID.invoiceSubmit">
          {{ 'platform.billing.actions.' + d.action | transloco }}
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
export class InvoiceActionDialog {
  protected readonly TID = ADMIN_TID;
  protected readonly ctx = dialogContext<InvoiceActionData, SaasAdminInvoiceActionResponse>();
  protected readonly d = this.ctx.data;
  private api = inject(BillingApi);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  /** the reason field's id (its label's `for`) */
  protected readonly reasonId = `invoice-reason-${Math.random().toString(36).slice(2, 9)}`;
  protected readonly reasonMax = BILLING_REASON_MAX;
  protected readonly capped = creditCapped(this.d.invoice, this.d.received ?? 0);
  protected readonly ceiling = creditCeiling(this.d.invoice, this.d.received ?? 0);
  protected readonly danger = invoiceActionDanger(this.d.action);
  protected readonly busy = signal(false);
  protected readonly refusal = signal<string | null>(null);

  readonly form = inject(NonNullableFormBuilder).group({
    reason: ['', [Validators.required, Validators.maxLength(BILLING_REASON_MAX)]],
    amount: [null as number | null],
  });
  private readonly amount = signal<number | null>(null);
  protected readonly amountError = computed(() => creditAmountError(this.amount(), this.ceiling));

  constructor() {
    this.form.controls.amount.valueChanges.subscribe((v) => this.amount.set(v ?? null));
  }

  async submit(): Promise<void> {
    if (this.busy()) return;
    const reason = this.form.controls.reason.value.trim();
    if (!reason) {
      this.form.controls.reason.setErrors({ required: true });
      this.form.markAllAsTouched();
      return;
    }
    if (this.d.action === 'credit' && this.amountError()) return;
    this.busy.set(true);
    this.ctx.busy(true);
    this.refusal.set(null);
    try {
      const amount = this.d.action === 'credit' ? this.form.controls.amount.value : null;
      const r = await firstValueFrom(this.api.action(this.d.invoice.id, this.d.action, { reason, amount }));
      this.ctx.busy(false);
      this.ctx.close(r);
    } catch (e) {
      const key = billingAdminErrorKey(e);
      if (key) this.refusal.set(this.i18n.t(key));
      else this.refusal.set(this.toast.message(e));
    } finally {
      this.busy.set(false);
      this.ctx.busy(false);
    }
  }
}
