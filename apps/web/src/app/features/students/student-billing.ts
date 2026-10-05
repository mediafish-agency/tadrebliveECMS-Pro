import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { TuiButton, TuiHint, TuiIcon, TuiNotification } from '@taiga-ui/core';
import { TuiSkeleton } from '@taiga-ui/kit';
import { TranslocoDirective } from '@jsverse/transloco';
import {
  PAYMENT_METHODS, PAY_STATUS, PLAN_TYPES, TID, installmentModel, paymentModel, round2, studentPlanModel,
  type InstallmentRow, type SelectionOption,
} from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';
import { I18N_PIPES, ltrNumber } from '../../core/i18n/pipes';
import { I18nService } from '../../core/i18n/i18n.service';
import { FormStore } from '../../engine/form/form-store';
import { StatusBadge } from '../../shared/ui/status-badge';
import { PaymentDialogs } from '../payments/payment-dialogs';
import { StudentFormState } from './student-form.state';

const KIND = installmentModel.fields['kind']?.options ?? [];
const PLAN_STATE = studentPlanModel.fields['state']?.options ?? [];
const DISCOUNT_REASON = studentPlanModel.fields['discountReason']?.options ?? [];
const PAYMENT_STATE = paymentModel.fields['state']?.options ?? [];

/**
 * «خطة الدفع والمدفوعات» tab: balance summary (due up to today, overdue, credit, next due), plan cards, installments,
 * payments (+ receipts), assign plan / collect. Monthly charges are billed up to the current month only.
 */
@Component({
  selector: 'ecms-student-billing',
  imports: [TuiButton, TuiHint, TuiIcon, TuiNotification, TuiSkeleton, TranslocoDirective, StatusBadge, ...I18N_PIPES],
  templateUrl: './student-billing.html',
  styleUrl: './student-billing.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StudentBilling {
  protected state = inject(StudentFormState);
  private form = inject(FormStore);
  private paymentDialogs = inject(PaymentDialogs);
  private auth = inject(AuthService);
  private i18n = inject(I18nService);
  protected readonly TID = TID;
  protected readonly PAY_STATUS = PAY_STATUS;
  protected readonly PLAN_STATE = PLAN_STATE;
  protected readonly PAYMENT_STATE = PAYMENT_STATE;

  readonly account = computed(() => (this.state.account.hasValue() ? this.state.account.value() : null));
  readonly canCollect = computed(() => this.auth.can('payment:collect'));
  /** open but due after today: this month before its due day, later course installments */
  readonly notDueYet = computed(() => {
    const b = this.account()?.balance;
    return b ? Math.max(0, round2(b.totalOpen - b.dueNow)) : 0;
  });
  /** a monthly plan bills each month when it starts (the note under the dues) */
  readonly hasMonthlyPlan = computed(() => (this.account()?.plans ?? []).some((p) => p['type'] === 'monthly' && p['state'] === 'active'));
  /** newest first, cancelled last */
  readonly installments = computed(() =>
    [...(this.account()?.installments ?? [])].sort(
      (a, b) => Number(a.payStatus === 'cancelled') - Number(b.payStatus === 'cancelled') || a.dueDate.localeCompare(b.dueDate) || a.id - b.id,
    ),
  );

  protected opt(list: readonly SelectionOption[], value: unknown): string {
    const o = list.find((x) => x.value === value);
    return o ? this.i18n.l(o.label) : value == null ? '' : String(value);
  }
  protected kind(i: InstallmentRow) { return this.opt(KIND, i.kind); }
  protected planType(v: unknown) { return this.opt(PLAN_TYPES, v); }
  protected method(v: unknown) { return this.opt(PAYMENT_METHODS, v); }
  protected reason(v: unknown) { return this.opt(DISCOUNT_REASON, v); }
  protected num(v: unknown): number { return Number(v ?? 0); }
  protected str(v: unknown): string | null { return v == null || v === '' ? null : String(v); }

  protected discountText(p: Record<string, unknown>): string | null {
    const type = p['discountType'];
    const value = this.num(p['discountValue']);
    if (!type || type === 'none' || !value) return null;
    const raw = type === 'percent' ? `${value}%` : `${value} ${this.i18n.lang() === 'ar' ? 'ج.م' : 'EGP'}`;
    const amount = this.i18n.lang() === 'ar' ? ltrNumber(raw) : raw;
    const why = this.reason(p['discountReason']);
    return why ? `${amount} · ${why}` : amount;
  }

  collect() {
    const id = this.state.studentId();
    if (!id) return;
    const name = this.form.record()?.['nameAr'];
    void this.paymentDialogs
      .receivePayment({ studentId: id, studentName: typeof name === 'string' ? name : null, amount: this.state.balance()?.dueNow || null })
      .then((r) => r && this.state.refresh());
  }

  assignPlan() {
    const id = this.state.studentId();
    if (!id) return;
    void this.paymentDialogs.assignPlan({ studentId: id }).then((ok) => ok && this.state.refresh());
  }
}
