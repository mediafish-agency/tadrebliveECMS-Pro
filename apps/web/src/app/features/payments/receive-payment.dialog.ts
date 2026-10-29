import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toObservable, toSignal } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { TuiButton, TuiCalendar, TuiError, TuiIcon, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiInputDate, TuiSkeleton } from '@taiga-ui/kit';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { catchError, of, switchMap } from 'rxjs';
import {
  STAFF_PAYMENT_METHODS, TID, cairoToday, canCollectAtPos, canSeeBalances, installmentModel, parseMoney, round2,
  type CollectPaymentRequest, type CollectPaymentResponse, type InstallmentRow, type SelectionOption, type StudentAccount,
} from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';
import { Toast } from '../../core/feedback/toast.service';
import { I18N_PIPES, MoneyPipe } from '../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { dialogContext } from '../../core/ui/dialogs';
import { isoToDay } from '../../core/ui/taiga.providers';
import { RecordPicker, type PickedRecord } from '../students/record-picker';
import { BillingApi, newIdempotencyKey } from './billing-api';
import { CollectSubmission } from '@ecms/client/payments/collect-submission';
import { routeDismissThrough } from './dialog-guard';
import { previewFifo } from '@ecms/client/payments/fifo';
import { paymentMismatch, type PaymentMismatch } from '@ecms/client/payments/payment-mismatch';

export interface ReceivePaymentData {
  studentId?: number | null;
  studentName?: string | null;
  /** suggested amount (e.g. the overdue amount) */
  amount?: number | null;
}

const KIND_OPTIONS = installmentModel.fields['kind']?.options ?? [];
/** request fields that have a label under payments.collect.fields.* */
const MISMATCH_FIELDS = ['studentId', 'amount', 'method', 'paymentDate', 'reference', 'enrollmentId', 'allocations'];

/**
 * تحصيل دفعة: student, big amount, method, reference, date, notes; live FIFO allocation preview over the
 * student's open installments, «الباقي بعد الدفع» (due up to today) and what goes to credit (رصيد): monthly charges
 * are billed up to the current month, so paying ahead is kept as credit. POST /api/payments with an Idempotency-Key.
 * Opened through PaymentDialogs. Esc / backdrop / × go through close(): refused while the payment is being sent,
 * and the dialog always resolves with the last payment it recorded.
 */
@Component({
  selector: 'ecms-receive-payment-dialog',
  imports: [
    ReactiveFormsModule, RouterLink, TuiButton, TuiButtonLoading, TuiCalendar, TuiError, TuiIcon, TuiInput, TuiInputDate, TuiLabel,
    TuiSkeleton, TuiTextfield, TranslocoDirective, RecordPicker, ...I18N_PIPES,
  ],
  providers: [provideTranslocoScope('payments'), MoneyPipe],
  templateUrl: './receive-payment.dialog.html',
  styleUrl: './receive-payment.dialog.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ReceivePaymentDialog {
  private readonly ctx = dialogContext<ReceivePaymentData | null | undefined, CollectPaymentResponse | undefined>();
  private readonly data: ReceivePaymentData = this.ctx.data ?? {};
  private billing = inject(BillingApi);
  private toast = inject(Toast);
  private auth = inject(AuthService);
  private money = inject(MoneyPipe);
  protected i18n = inject(I18nService);
  protected readonly TID = TID;
  /** the student picker's fields: «المستحق» only for users who may see balances (the API refuses it to the others) */
  protected readonly pickerFields = canSeeBalances(this.auth.user()) ? ['nameAr', 'code', 'phone', 'balanceDue'] : ['nameAr', 'code', 'phone'];

  readonly student = signal<PickedRecord | null>(
    this.data.studentId ? { id: this.data.studentId, nameAr: this.data.studentName ?? `#${this.data.studentId}` } : null,
  );
  readonly account = signal<StudentAccount | null>(null);
  readonly loadingAccount = signal(false);
  private readonly submission = new CollectSubmission<CollectPaymentResponse>(newIdempotencyKey);
  readonly pending = this.submission.pending;
  readonly result = this.submission.result;
  /** amount of the payment on the success screen */
  readonly paidAmount = signal(0);
  /** the server already recorded a different payment with this idempotency key */
  readonly mismatch = signal<PaymentMismatch | null>(null);

  protected readonly today = isoToDay(cairoToday());
  readonly form = new FormGroup({
    amount: new FormControl(this.data.amount ? String(round2(this.data.amount)) : '', { nonNullable: true, validators: [Validators.required] }),
    method: new FormControl('cash', { nonNullable: true }),
    reference: new FormControl('', { nonNullable: true }),
    /** 'YYYY-MM-DD' (tuiInputDate value transformer) */
    paymentDate: new FormControl<string | null>(cairoToday()),
    notes: new FormControl('', { nonNullable: true }),
  });

  private readonly amountText = toSignal(this.form.controls.amount.valueChanges, { initialValue: this.form.controls.amount.value });
  readonly method = toSignal(this.form.controls.method.valueChanges, { initialValue: 'cash' });
  readonly amount = computed(() => parseMoney(this.amountText()) ?? 0);
  readonly amountValid = computed(() => this.amount() > 0);
  /** payment:collect, never a teacher-limited user (the API refuses them too) */
  readonly canCollect = computed(() => canCollectAtPos(this.auth.user()));
  readonly needsReference = computed(() => this.method() !== 'cash');
  readonly canSubmit = computed(() => !!this.student() && this.amountValid() && this.canCollect() && !this.pending());

  private readonly enabledMethods = toSignal(this.billing.centerSettings(), { initialValue: null });
  readonly methods = computed<SelectionOption[]>(() => {
    const enabled = this.enabledMethods()?.paymentMethods;
    // what staff record (D4: never a system method such as carrier_cod)
    const list = enabled?.length ? STAFF_PAYMENT_METHODS.filter((m) => enabled.includes(m.value)) : STAFF_PAYMENT_METHODS;
    return list.length ? list : STAFF_PAYMENT_METHODS;
  });

  readonly balance = computed(() => this.account()?.balance ?? null);
  /** FIFO like the server; what the open charges do not take is credit (monthly charges exist up to this month) */
  readonly preview = computed(() => previewFifo(this.account()?.installments ?? [], this.amount()));
  /** still due up to today after the payment; what is open but not due yet is shown apart (laterAfter) */
  readonly remainingAfter = computed(() => this.preview().dueAfter);
  readonly laterAfter = computed(() => this.preview().laterAfter);
  readonly creditAfter = computed(() => round2((this.balance()?.credit ?? 0) + this.preview().unallocated));

  constructor() {
    const destroyRef = inject(DestroyRef);
    routeDismissThrough(this.ctx, () => this.close());
    // closed some other way (navigation) while sending: the request still completes; say so instead of staying silent
    destroyRef.onDestroy(() => this.submission.detach());

    toObservable(this.student)
      .pipe(
        switchMap((s) => {
          this.account.set(null);
          if (!s) return of(null);
          this.loadingAccount.set(true);
          return this.billing.account(s.id).pipe(catchError(() => of(null)));
        }),
        takeUntilDestroyed(destroyRef),
      )
      .subscribe((acc) => {
        this.account.set(acc);
        this.loadingAccount.set(false);
      });

    // nothing can be edited while the payment is being sent
    effect(() => (this.pending() ? this.form.disable({ emitEvent: false }) : this.form.enable({ emitEvent: false })));

    // keep the chosen method valid when the center restricts methods
    effect(() => {
      const values = this.methods().map((m) => m.value);
      if (!values.includes(this.form.controls.method.value)) this.form.controls.method.setValue(values[0] ?? 'cash');
    });
  }

  protected studentName(r: PickedRecord): string {
    const name = r['nameAr'] ?? r['name'] ?? r['display'];
    return typeof name === 'string' && name ? name : `#${r.id}`;
  }

  protected studentSubtitle = (r: PickedRecord): string | null => {
    const parts = [r['code'], r['phone']].filter((x): x is string => typeof x === 'string' && !!x);
    const due = Number(r['balanceDue'] ?? 0);
    if (due > 0) parts.push(`${this.i18n.lang() === 'ar' ? 'المستحق:' : 'Due'} ${this.money.transform(due)}`);
    return parts.join(' · ') || null;
  };

  protected installmentLabel(i: InstallmentRow): string {
    const kind = KIND_OPTIONS.find((o) => o.value === i.kind);
    const parts = [kind ? this.i18n.l(kind.label) : i.kind];
    if (i.groupName) parts.push(i.groupName);
    return parts.join(' · ');
  }

  protected fieldKey(field: string): string {
    return `payments.collect.fields.${MISMATCH_FIELDS.includes(field) ? field : 'other'}`;
  }

  protected fill(amount: number | null | undefined) {
    if (amount && amount > 0) this.form.controls.amount.setValue(String(round2(amount)));
  }

  submit() {
    const s = this.student();
    this.form.controls.amount.markAsTouched();
    if (!s || !this.canSubmit()) return;
    // after a mismatch, sending the original details again (same key) returns the receipt already recorded
    this.mismatch.set(null);
    const v = this.form.getRawValue();
    const body: CollectPaymentRequest = {
      studentId: s.id,
      amount: this.amount(),
      method: v.method,
      reference: this.needsReference() ? v.reference.trim() || null : null,
      paymentDate: v.paymentDate ?? undefined,
      notes: v.notes.trim() || null,
    };
    this.paidAmount.set(body.amount);
    this.submission.submit((key) => this.billing.collect(body, key), {
      error: (e) => {
        const m = paymentMismatch(e);
        if (m) this.mismatch.set(m);
        else this.toast.error(e);
      },
      late: (r) => this.toast.success(`${this.i18n.t('payments.collect.success')} · ${this.i18n.t('payments.collect.receiptNo')} ${r.receiptNo}`),
    });
  }

  /**
   * After a 409 idempotency_mismatch the cashier checked the account and confirms this is really another payment:
   * a new idempotency key, so the next «تحصيل» records it as a new payment.
   */
  recordAsNew() {
    if (this.submission.next()) this.mismatch.set(null);
  }

  printReceipt() {
    const r = this.result();
    if (r) window.open(`/print/receipt/${r.paymentId}`, '_blank', 'noopener');
  }

  /** Reset for the next student; a new collection gets a new idempotency key. */
  another() {
    if (!this.submission.next()) return;
    this.mismatch.set(null);
    this.student.set(null);
    this.form.reset({ amount: '', method: this.methods()[0]?.value ?? 'cash', reference: '', paymentDate: cairoToday(), notes: '' });
  }

  /** Cancel / Close / × / Esc / backdrop. Refused while a payment is being sent; returns the last recorded payment. */
  close() {
    if (!this.submission.canClose()) return;
    this.ctx.close(this.submission.closeValue());
  }
}
