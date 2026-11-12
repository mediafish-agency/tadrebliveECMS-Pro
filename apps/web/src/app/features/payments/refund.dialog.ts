import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toObservable, toSignal } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { TuiButton, TuiCalendar, TuiCheckbox, TuiError, TuiIcon, TuiInput, TuiLabel, TuiNotification, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiInputDate, TuiSkeleton } from '@taiga-ui/kit';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { catchError, debounceTime, map, of, switchMap, tap } from 'rxjs';
import {
  STAFF_PAYMENT_METHODS, PLAN_TYPES, TID, cairoToday, canRefund, installmentModel, parseMoney,
  type ApiError, type RefundCandidate, type RefundClosedPlan, type RefundChargeLine, type RefundPreview, type RefundResponse, type SelectionOption,
} from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';
import { ConfirmService } from '../../core/feedback/confirm.dialog';
import { Toast } from '../../core/feedback/toast.service';
import { I18N_PIPES, MoneyPipe } from '../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { dialogContext } from '../../core/ui/dialogs';
import { isoToDay } from '../../core/ui/taiga.providers';
import { BillingApi, newIdempotencyKey } from './billing-api';
import { CollectSubmission } from '@ecms/client/payments/collect-submission';
import { routeDismissThrough } from './dialog-guard';
import { chosenIds, followMax, isTicked, notEligibleIds, readDeduction, refundRequest, refundSplit, ticksMonthly, total } from './refund-form';

export interface RefundDialogData {
  studentId: number;
  studentName: string;
}

const KIND_OPTIONS = installmentModel.fields['kind']?.options ?? [];
const REASON_MAX = 300;

type PreviewState = { status: 'loading' } | { status: 'ok'; preview: RefundPreview } | { status: 'error'; error: unknown };


/**
 * «استرداد مبلغ للطالب» (permission payment:refund). The server works out the most that can be refunded with a dry run
 * of the refund itself (POST /api/refunds/preview, again 250 ms after each tick or the withdraw option): the credit +
 * what the ticked charges had paid (released) − the student's open dues that money pays first = the maximum. The
 * amount follows the maximum until edited, never above it; an optional deduction («مبلغ مستقطع») is kept by the center;
 * the rest stays credit. «سحب الطالب من جميع المجموعات» asks for a confirmation. The refund itself is sent once with an
 * Idempotency-Key (CollectSubmission); the success screen offers the voucher («طباعة إيصال الاسترداد»).
 * Opened through PaymentDialogs.refund; Esc / backdrop / × go through close() (refused while sending).
 */
@Component({
  selector: 'ecms-refund-dialog',
  imports: [
    FormsModule, ReactiveFormsModule, TuiButton, TuiButtonLoading, TuiCalendar, TuiCheckbox, TuiError, TuiIcon, TuiInput, TuiInputDate, TuiLabel,
    TuiNotification, TuiSkeleton, TuiTextfield, TranslocoDirective, ...I18N_PIPES,
  ],
  providers: [provideTranslocoScope('payments'), MoneyPipe],
  templateUrl: './refund.dialog.html',
  styleUrl: './refund.dialog.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RefundDialog {
  private readonly ctx = dialogContext<RefundDialogData, RefundResponse | undefined>();
  protected readonly data = this.ctx.data;
  private billing = inject(BillingApi);
  private toast = inject(Toast);
  private auth = inject(AuthService);
  private confirm = inject(ConfirmService);
  protected i18n = inject(I18nService);
  protected readonly TID = TID;

  private readonly submission = new CollectSubmission<RefundResponse>(newIdempotencyKey);
  readonly pending = this.submission.pending;
  readonly result = this.submission.result;
  readonly canRefund = computed(() => canRefund(this.auth.user()));

  protected readonly today = isoToDay(cairoToday());
  readonly form = new FormGroup({
    deactivate: new FormControl(false, { nonNullable: true }),
    amount: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    deduction: new FormControl('', { nonNullable: true }),
    method: new FormControl('cash', { nonNullable: true }),
    reference: new FormControl('', { nonNullable: true }),
    /** 'YYYY-MM-DD' (tuiInputDate value transformer) */
    refundDate: new FormControl<string | null>(cairoToday()),
    reason: new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.minLength(3), Validators.maxLength(REASON_MAX)] }),
    notes: new FormControl('', { nonNullable: true }),
  });

  /** the charges the user ticked (installment ids) */
  readonly chosen = signal<ReadonlySet<number>>(new Set());
  readonly deactivate = toSignal(this.form.controls.deactivate.valueChanges, { initialValue: false });
  private readonly retries = signal(0);
  readonly state = signal<PreviewState>({ status: 'loading' });
  readonly preview = computed(() => {
    const s = this.state();
    return s.status === 'ok' ? s.preview : null;
  });
  /** the last good preview, kept on screen (dimmed) while the next one loads */
  readonly shown = signal<RefundPreview | null>(null);
  readonly max = computed(() => this.shown()?.refundable ?? 0);
  readonly releasedTotal = computed(() => total(this.shown()?.released ?? []));
  readonly settledTotal = computed(() => total(this.shown()?.settled ?? []));
  readonly withdrawnGroups = computed(() => (this.shown()?.withdrawn ?? []).map((w) => w.groupName));
  /** a ticked monthly charge: that month is never billed again for the enrollment (a price change is «تعديل الخطة») */
  readonly monthlyTicked = computed(() => ticksMonthly(this.shown()?.candidates ?? [], this.chosen()));
  /** general plans (no group) the withdrawal closes */
  readonly closedPlans = computed(() => (this.shown()?.closedPlans ?? []).map((p) => this.planName(p)));
  /** «، » in Arabic, «, » in English */
  protected readonly sep = computed(() => (this.i18n.lang() === 'ar' ? '، ' : ', '));

  /** the user edited the amount: it stops following the maximum */
  private edited = false;
  private readonly amountText = toSignal(this.form.controls.amount.valueChanges, { initialValue: '' });
  private readonly deductionText = toSignal(this.form.controls.deduction.valueChanges, { initialValue: '' });
  readonly method = toSignal(this.form.controls.method.valueChanges, { initialValue: 'cash' });
  readonly needsReference = computed(() => this.method() !== 'cash');
  readonly deduction = computed(() => readDeduction(this.deductionText()));
  readonly split = computed(() => refundSplit(this.max(), parseMoney(this.amountText()), this.deduction().value, this.deduction().valid));
  readonly ready = computed(() => this.state().status === 'ok');
  readonly canSubmit = computed(() => this.ready() && this.canRefund() && !this.pending() && this.split().error === null && this.max() > 0);

  private readonly enabledMethods = toSignal(this.billing.centerSettings(), { initialValue: null });
  readonly methods = computed<SelectionOption[]>(() => {
    const enabled = this.enabledMethods()?.paymentMethods;
    // what staff record (D4: never a system method such as carrier_cod)
    const list = enabled?.length ? STAFF_PAYMENT_METHODS.filter((m) => enabled.includes(m.value)) : STAFF_PAYMENT_METHODS;
    return list.length ? list : STAFF_PAYMENT_METHODS;
  });

  constructor() {
    const destroyRef = inject(DestroyRef);
    routeDismissThrough(this.ctx, () => this.close());
    destroyRef.onDestroy(() => this.submission.detach());

    const request = computed(() => ({
      studentId: this.data.studentId,
      chargeIds: chosenIds(this.chosen(), null),
      deactivate: this.deactivate(),
      retry: this.retries(),
    }));
    toObservable(request)
      .pipe(
        // loading at once: nothing is submitted against the previous ticks during the debounce
        tap(() => this.state.set({ status: 'loading' })),
        debounceTime(250),
        switchMap(({ retry: _retry, ...req }) =>
          this.billing.previewRefund(req).pipe(
            map((preview): PreviewState => ({ status: 'ok', preview })),
            catchError((error: unknown) => of<PreviewState>({ status: 'error', error })),
          ),
        ),
        takeUntilDestroyed(destroyRef),
      )
      .subscribe((s) => {
        this.state.set(s);
        if (s.status === 'ok') this.applyPreview(s.preview);
        // ticks that stopped being candidates (another refund, a payment voided in the meantime): dropped, asked again
        if (s.status === 'error') this.dropTicks(notEligibleIds(s.error));
      });

    // nothing can be edited while the refund is being sent
    effect(() => (this.pending() ? this.form.disable({ emitEvent: false }) : this.form.enable({ emitEvent: false })));

    // keep the chosen method valid when the center restricts methods
    effect(() => {
      const values = this.methods().map((m) => m.value);
      if (!values.includes(this.form.controls.method.value)) this.form.controls.method.setValue(values[0] ?? 'cash');
    });
  }

  private applyPreview(p: RefundPreview): void {
    this.shown.set(p);
    // ticks of charges that are no longer candidates (another refund in the meantime) are dropped
    const keep = chosenIds(this.chosen(), p);
    if (keep.length !== this.chosen().size) this.chosen.set(new Set(keep));
    this.follow();
  }

  /** The amount follows the maximum (less the deduction) until edited; never above the maximum. */
  private follow(): void {
    const next = followMax(parseMoney(this.form.controls.amount.value), this.max(), this.edited, readDeduction(this.form.controls.deduction.value).value);
    const text = next > 0 ? String(next) : '0';
    if (this.form.controls.amount.value !== text) this.form.controls.amount.setValue(text);
  }

  protected onAmountInput(): void {
    this.edited = true;
  }

  /** A deduction typed while the amount follows the maximum: the amount makes room for it. */
  protected onDeductionInput(): void {
    if (!this.edited) this.follow();
  }

  /** «الحد الأقصى»: back to following the maximum (less the deduction). */
  protected useMax(): void {
    this.edited = false;
    this.follow();
  }

  protected ticked(c: RefundCandidate): boolean {
    return isTicked(c, this.chosen());
  }

  protected toggle(c: RefundCandidate, on: boolean): void {
    if (c.autoCancelled) return;
    const next = new Set(this.chosen());
    if (on) next.add(c.id);
    else next.delete(c.id);
    this.chosen.set(next);
  }

  protected retry(): void {
    this.retries.update((n) => n + 1);
  }

  private dropTicks(ids: readonly number[]): void {
    if (!ids.length) return;
    const next = new Set([...this.chosen()].filter((id) => !ids.includes(id)));
    if (next.size !== this.chosen().size) this.chosen.set(next);
  }

  protected planName(p: RefundClosedPlan): string {
    if (p.planName) return this.i18n.l(p.planName);
    const type = PLAN_TYPES.find((o) => o.value === p.type);
    return type ? this.i18n.l(type.label) : p.type;
  }

  protected chargeLabel(c: Pick<RefundCandidate, 'kind' | 'seqNo' | 'groupName'> | RefundChargeLine): string {
    const kind = KIND_OPTIONS.find((o) => o.value === c.kind);
    const parts = [kind ? this.i18n.l(kind.label) : c.kind];
    if (c.kind === 'installment') parts[0] = `${parts[0]} ${c.seqNo}`;
    if (c.groupName) parts.push(c.groupName);
    return parts.join(' · ');
  }

  async submit(): Promise<void> {
    this.form.markAllAsTouched();
    const p = this.shown();
    if (!p || !this.canSubmit() || this.form.controls.reason.invalid) return;
    const v = this.form.getRawValue();
    const body = refundRequest({
      studentId: this.data.studentId,
      chargeIds: chosenIds(this.chosen(), p),
      deactivate: v.deactivate,
      amount: this.split().amount,
      deduction: this.split().deduction,
      method: v.method,
      reference: v.reference,
      refundDate: v.refundDate,
      reason: v.reason,
      notes: v.notes,
    });
    if (body.deactivate) {
      const groups = this.withdrawnGroups();
      const plans = this.closedPlans();
      const message = [
        groups.length
          ? this.i18n.t('payments.refund.confirmBody', { name: this.data.studentName, groups: groups.join(this.sep()) })
          : this.i18n.t('payments.refund.confirmNoGroups', { name: this.data.studentName }),
        plans.length ? this.i18n.t('payments.refund.confirmPlans', { plans: plans.join(this.sep()) }) : '',
      ].filter(Boolean).join('\n');
      const ok = await this.confirm.ask({
        title: this.i18n.t('payments.refund.confirmTitle'),
        message,
        confirmText: this.i18n.t('payments.refund.confirm'),
        danger: true,
        icon: 'user-x',
      });
      if (!ok) return;
    }
    this.submission.submit((key) => this.billing.refund(body, key), {
      error: (e) => {
        this.toast.error(e);
        // the maximum moved (another payment / refund) or a tick is no longer a candidate: show the new numbers
        const code = (e as { error?: ApiError })?.error?.code;
        if (code === 'refund_charge_not_eligible') this.dropTicks(notEligibleIds(e));
        if (code === 'refund_exceeds_credit' || code === 'refund_charge_not_eligible') this.retry();
      },
      late: (r) => this.toast.success(`${this.i18n.t('payments.refund.success')} · ${r.refundNo}`),
    });
  }

  printVoucher(): void {
    const r = this.result();
    if (r) window.open(`/print/refund/${r.refundId}`, '_blank', 'noopener');
  }

  /** Cancel / Close / × / Esc / backdrop. Refused while the refund is being sent; returns the refund when made. */
  close(): void {
    if (!this.submission.canClose()) return;
    this.ctx.close(this.submission.closeValue());
  }
}
