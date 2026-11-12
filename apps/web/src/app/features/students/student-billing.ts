import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { TuiButton, TuiHint, TuiIcon, TuiNotification } from '@taiga-ui/core';
import { TuiSkeleton } from '@taiga-ui/kit';
import { TranslocoDirective } from '@jsverse/transloco';
import {
  PAYMENT_METHODS, PAY_STATUS, PLAN_TYPES, REFUND_DEDUCTION_NOTE, REFUND_STATES, TID, cairoToday, canCollectAtPos, canRefund, installmentModel,
  isTeacherLimited, paymentModel, round2, studentPlanModel, userCan,
  type InstallmentRow, type RefundResponse, type RefundRow, type SelectionOption, type StudentAccount,
} from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';
import { ConfirmService } from '../../core/feedback/confirm.dialog';
import { I18N_PIPES, ltrNumber } from '../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { FormStore } from '../../engine/form/form-store';
import { StatusBadge } from '../../shared/ui/status-badge';
import { PaymentDialogs } from '../payments/payment-dialogs';
import { planTermsOf } from '../payments/plan-edit';
import { currentMonthDues } from '../payments/plan-preview';
import { hasRefundable } from '../payments/refund-form';
import { StudentFormState } from './student-form.state';

const KIND = installmentModel.fields['kind']?.options ?? [];
const PLAN_STATE = studentPlanModel.fields['state']?.options ?? [];
const DISCOUNT_REASON = studentPlanModel.fields['discountReason']?.options ?? [];
const PAYMENT_STATE = paymentModel.fields['state']?.options ?? [];

type AccountPlan = StudentAccount['plans'][number];

/**
 * «خطة الدفع والمدفوعات» tab: balance summary (due up to today, overdue, credit, next due), plan cards, installments,
 * payments (+ receipts), refunds («عمليات الاسترداد»: voucher, «إلغاء الاسترداد»), assign plan / collect / «استرداد», and
 * «تعديل الخطة» on the active monthly plan's card.
 * Monthly charges are billed up to the current month only.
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
  private confirm = inject(ConfirmService);
  private i18n = inject(I18nService);
  protected readonly TID = TID;
  protected readonly PAY_STATUS = PAY_STATUS;
  protected readonly PLAN_STATE = PLAN_STATE;
  protected readonly PAYMENT_STATE = PAYMENT_STATE;
  protected readonly REFUND_STATES = REFUND_STATES;

  readonly account = computed(() => (this.state.account.hasValue() ? this.state.account.value() : null));
  /** «تحصيل»: payment:collect, never a teacher-limited user (teachers never take money) */
  readonly canCollect = computed(() => canCollectAtPos(this.auth.user()));
  /** a teacher-limited user never takes money: no «تحصيل» at all (the tab itself is hidden for them, StudentFormState) */
  readonly teacherLimited = computed(() => {
    const u = this.auth.user();
    return !!u && isTeacherLimited(u);
  });
  readonly canRefund = computed(() => canRefund(this.auth.user()));
  /**
   * «تعيين خطة» / «تعديل الخطة»: student-plan:create or payment:collect (the API's PLAN_PERMS), never a teacher-limited
   * user.
   */
  readonly canManagePlans = computed(() => {
    const u = this.auth.user();
    return !!u && !isTeacherLimited(u) && (userCan(u, 'student-plan:create') || userCan(u, 'payment:collect'));
  });
  /** «تعديل الخطة»: the monthly price needs student-plan:update (the accountant, the admin, the owner); the discount does not */
  readonly canChangePrice = computed(() => {
    const u = this.auth.user();
    return !!u && !isTeacherLimited(u) && userCan(u, 'student-plan:update');
  });
  /** refunds (the «عمليات الاسترداد» section, the voucher) need payment:refund or refund:read — never a teacher-limited user */
  readonly canSeeVoucher = computed(() => {
    const u = this.auth.user();
    return !!u && !isTeacherLimited(u) && (this.auth.can('refund:read') || this.auth.can('payment:refund'));
  });
  readonly refundable = computed(() => hasRefundable(this.account()));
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
  /** an `extra` charge's note; the refund deduction's stored Arabic note in the user's language */
  protected note(i: InstallmentRow): string | null {
    if (!i.note) return null;
    return i.note === REFUND_DEDUCTION_NOTE ? this.i18n.t('students.billing.deductionNote') : i.note;
  }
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

  /**
   * «تعيين خطة»: the dialog preselects the student's only active enrollment (its own list of enrollments, which this
   * account does not hold); the account's current-month charges tell it which group's month would keep its old price.
   */
  assignPlan() {
    const id = this.state.studentId();
    if (!id) return;
    const acc = this.account();
    const dues = acc ? currentMonthDues(acc.plans, acc.installments, cairoToday()) : null;
    void this.paymentDialogs.assignPlan({ studentId: id, currentMonthDues: dues }).then((ok) => ok && this.state.refresh());
  }

  /** «تعديل الخطة» is offered on an active monthly plan (the API edits no other). */
  protected editable(p: AccountPlan): boolean {
    return p['state'] === 'active' && p['type'] === 'monthly';
  }

  /** «تعديل الخطة»: new monthly price / discount from the current month; the account is reloaded after the change. */
  editPlan(p: AccountPlan) {
    if (!this.editable(p)) return;
    void this.paymentDialogs
      .editPlan({
        studentPlanId: p.id,
        planName: p.plan?.display || this.planType(p['type']) || null,
        groupName: p.group?.display ?? null,
        terms: planTermsOf(p),
        canChangePrice: this.canChangePrice(),
      })
      .then((ok) => ok && this.state.refresh());
  }

  /** «استرداد»: refresh the account; a withdrawal also changed the student's status and enrollments → reload the form. */
  async refund() {
    const id = this.state.studentId();
    if (!id) return;
    const name = this.form.record()?.['nameAr'];
    const r = await this.paymentDialogs.refund({ studentId: id, studentName: typeof name === 'string' ? name : `#${id}` });
    if (!r) return;
    this.state.refresh();
    if (r.deactivated) await this.reloadStudent(r);
  }

  /** The status and the enrollments changed on the server: reload the record (asking first when there are unsaved edits). */
  private async reloadStudent(_r: RefundResponse) {
    if (this.form.dirty()) {
      const ok = await this.confirm.ask({
        title: this.i18n.t('students.billing.reloadTitle'),
        message: this.i18n.t('students.billing.reloadBody'),
        confirmText: this.i18n.t('students.billing.reload'),
        icon: 'refresh-cw',
      });
      if (!ok) return;
    }
    await this.form.reload();
  }

  async voidRefund(r: RefundRow) {
    const done = await this.paymentDialogs.voidRefund({ refundId: r.id, refundNo: r.refundNo, amount: r.amount });
    if (done) this.state.refresh();
  }
}
