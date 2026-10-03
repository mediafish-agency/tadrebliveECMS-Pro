import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { TranslocoDirective } from '@jsverse/transloco';
import {
  PAYMENT_METHODS, PAY_STATUS, PLAN_TYPES, TID, installmentModel, paymentModel, studentPlanModel,
  type InstallmentRow, type SelectionOption,
} from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { I18nService } from '../../core/i18n/i18n.service';
import { FormStore } from '../../engine/form/form-store';
import { StatusBadge } from '../../shared/ui/status-badge';
import { openAssignPlan } from '../payments/assign-plan.dialog';
import { openReceivePayment } from '../payments/receive-payment.dialog';
import { m2o } from '../groups/groups-api';
import { StudentFormState } from './student-form.state';

const KIND = installmentModel.fields['kind']?.options ?? [];
const PLAN_STATE = studentPlanModel.fields['state']?.options ?? [];
const DISCOUNT_REASON = studentPlanModel.fields['discountReason']?.options ?? [];
const PAYMENT_STATE = paymentModel.fields['state']?.options ?? [];

/** «خطة الدفع والمدفوعات» tab: balance summary, plan cards, installments, payments (+ receipts), assign plan / collect. */
@Component({
  selector: 'ecms-student-billing',
  imports: [MatButtonModule, MatIconModule, MatProgressBarModule, TranslocoDirective, StatusBadge, ...I18N_PIPES],
  templateUrl: './student-billing.html',
  styleUrl: './student-billing.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StudentBilling {
  protected state = inject(StudentFormState);
  private form = inject(FormStore);
  private dialog = inject(MatDialog);
  private auth = inject(AuthService);
  private i18n = inject(I18nService);
  protected readonly TID = TID;
  protected readonly PAY_STATUS = PAY_STATUS;
  protected readonly PLAN_STATE = PLAN_STATE;
  protected readonly PAYMENT_STATE = PAYMENT_STATE;
  protected readonly m2o = m2o;

  readonly account = computed(() => (this.state.account.hasValue() ? this.state.account.value() : null));
  readonly canCollect = computed(() => this.auth.can('payment:collect'));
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
    const amount = type === 'percent' ? `${value}%` : `${value} ${this.i18n.lang() === 'ar' ? 'ج.م' : 'EGP'}`;
    const why = this.reason(p['discountReason']);
    return why ? `${amount} · ${why}` : amount;
  }

  collect() {
    const id = this.state.studentId();
    if (!id) return;
    const name = this.form.record()?.['nameAr'];
    openReceivePayment(this.dialog, { studentId: id, studentName: typeof name === 'string' ? name : null, amount: this.state.balance()?.dueNow || null })
      .afterClosed()
      .subscribe((r) => r && this.state.refresh());
  }

  assignPlan() {
    const id = this.state.studentId();
    if (!id) return;
    openAssignPlan(this.dialog, { studentId: id }).afterClosed().subscribe((ok) => ok && this.state.refresh());
  }

}
