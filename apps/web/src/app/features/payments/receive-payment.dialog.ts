import { ESCAPE, hasModifierKey } from '@angular/cdk/keycodes';
import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toObservable, toSignal } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MAT_DIALOG_DATA, MatDialog, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { catchError, filter, merge, of, switchMap } from 'rxjs';
import {
  PAYMENT_METHODS, TID, installmentModel, parseMoney, round2,
  type CollectPaymentRequest, type CollectPaymentResponse, type InstallmentRow, type SelectionOption, type StudentAccount,
} from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';
import { Toast } from '../../core/feedback/toast.service';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { I18nService } from '../../core/i18n/i18n.service';
import { RecordPicker, type PickedRecord } from '../students/record-picker';
import { BillingApi, newIdempotencyKey } from './billing-api';
import { CollectSubmission } from './collect-submission';
import { cairoTodayDate, toIsoDate } from './dates';
import { previewFifo } from './fifo';

export interface ReceivePaymentData {
  studentId?: number | null;
  studentName?: string | null;
  /** suggested amount (e.g. the overdue amount) */
  amount?: number | null;
}

/**
 * Opens the receive-payment dialog; resolves to the last payment recorded in it (also after «collect from another
 * student»), or undefined when it was closed without paying. Esc / backdrop are handled by the dialog itself so it
 * cannot be dismissed while a payment is being sent.
 */
export function openReceivePayment(dialog: MatDialog, data: ReceivePaymentData = {}) {
  return dialog.open<ReceivePaymentDialog, ReceivePaymentData, CollectPaymentResponse | undefined>(ReceivePaymentDialog, {
    data,
    width: '760px',
    maxWidth: '96vw',
    disableClose: true,
    autoFocus: data.studentId ? 'input[inputmode=decimal]' : 'first-tabbable',
  });
}

const KIND_OPTIONS = installmentModel.fields['kind']?.options ?? [];

/**
 * تحصيل دفعة: student, big amount, method, reference, date, notes; live FIFO allocation preview over the
 * student's open installments and «الباقي بعد الدفع». POST /api/payments with an Idempotency-Key.
 */
@Component({
  selector: 'ecms-receive-payment-dialog',
  imports: [
    ReactiveFormsModule, MatDialogModule, MatButtonModule, MatButtonToggleModule, MatDatepickerModule, MatFormFieldModule,
    MatIconModule, MatInputModule, MatProgressBarModule, TranslocoDirective, RecordPicker, ...I18N_PIPES,
  ],
  providers: [provideTranslocoScope('payments')],
  templateUrl: './receive-payment.dialog.html',
  styleUrl: './receive-payment.dialog.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ReceivePaymentDialog {
  private data = inject<ReceivePaymentData | null>(MAT_DIALOG_DATA, { optional: true }) ?? {};
  private ref = inject(MatDialogRef<ReceivePaymentDialog, CollectPaymentResponse | undefined>);
  private billing = inject(BillingApi);
  private toast = inject(Toast);
  private auth = inject(AuthService);
  protected i18n = inject(I18nService);
  protected readonly TID = TID;

  readonly student = signal<PickedRecord | null>(
    this.data.studentId ? { id: this.data.studentId, nameAr: this.data.studentName ?? `#${this.data.studentId}` } : null,
  );
  readonly account = signal<StudentAccount | null>(null);
  readonly loadingAccount = signal(false);
  private readonly submission = new CollectSubmission<CollectPaymentResponse>(newIdempotencyKey);
  readonly pending = this.submission.pending;
  readonly result = this.submission.result;

  readonly form = new FormGroup({
    amount: new FormControl(this.data.amount ? String(this.data.amount) : '', { nonNullable: true, validators: [Validators.required] }),
    method: new FormControl('cash', { nonNullable: true }),
    reference: new FormControl('', { nonNullable: true }),
    paymentDate: new FormControl<Date>(cairoTodayDate(), { nonNullable: true }),
    notes: new FormControl('', { nonNullable: true }),
  });

  private readonly amountText = toSignal(this.form.controls.amount.valueChanges, { initialValue: this.form.controls.amount.value });
  readonly method = toSignal(this.form.controls.method.valueChanges, { initialValue: 'cash' });
  readonly amount = computed(() => parseMoney(this.amountText()) ?? 0);
  readonly amountValid = computed(() => this.amount() > 0);
  readonly canCollect = computed(() => this.auth.can('payment:collect'));
  readonly needsReference = computed(() => this.method() !== 'cash');

  private readonly enabledMethods = toSignal(this.billing.centerSettings(), { initialValue: null });
  readonly methods = computed<SelectionOption[]>(() => {
    const enabled = this.enabledMethods()?.paymentMethods;
    const list = enabled?.length ? PAYMENT_METHODS.filter((m) => enabled.includes(m.value)) : PAYMENT_METHODS;
    return list.length ? list : PAYMENT_METHODS;
  });

  readonly balance = computed(() => this.account()?.balance ?? null);
  readonly preview = computed(() => previewFifo(this.account()?.installments ?? [], this.amount()));
  readonly remainingAfter = computed(() => this.preview().openAfter);
  readonly creditAfter = computed(() => round2((this.balance()?.credit ?? 0) + this.preview().unallocated));

  constructor() {
    const destroyRef = inject(DestroyRef);

    // Esc / backdrop go through close(): ignored while a payment is in flight, and they return the payment result
    this.ref.disableClose = true;
    merge(
      this.ref.backdropClick(),
      this.ref.keydownEvents().pipe(filter((e) => e.keyCode === ESCAPE && !hasModifierKey(e))),
    )
      .pipe(takeUntilDestroyed(destroyRef))
      .subscribe((e) => {
        e.preventDefault();
        this.close();
      });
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

    // keep the chosen method valid when the center restricts methods
    effect(() => {
      const values = this.methods().map((m) => m.value);
      if (!values.includes(this.form.controls.method.value)) this.form.controls.method.setValue(values[0] ?? 'cash');
    });
  }

  protected studentSubtitle = (r: PickedRecord): string | null => {
    const parts = [r['code'], r['phone']].filter((x): x is string => typeof x === 'string' && !!x);
    const due = Number(r['balanceDue'] ?? 0);
    if (due > 0) parts.push(`${this.i18n.lang() === 'ar' ? 'عليه' : 'Due'} ${due}`);
    return parts.join(' · ') || null;
  };

  protected installmentLabel(i: InstallmentRow): string {
    const kind = KIND_OPTIONS.find((o) => o.value === i.kind);
    const parts = [kind ? this.i18n.l(kind.label) : i.kind];
    if (i.groupName) parts.push(i.groupName);
    return parts.join(' · ');
  }

  protected fill(amount: number | null | undefined) {
    if (amount && amount > 0) this.form.controls.amount.setValue(String(round2(amount)));
  }

  submit() {
    const s = this.student();
    if (!s || !this.amountValid() || this.pending() || !this.canCollect()) return;
    const v = this.form.getRawValue();
    const body: CollectPaymentRequest = {
      studentId: s.id,
      amount: this.amount(),
      method: v.method,
      reference: this.needsReference() ? v.reference.trim() || null : null,
      paymentDate: toIsoDate(v.paymentDate) ?? undefined,
      notes: v.notes.trim() || null,
    };
    this.submission.submit((key) => this.billing.collect(body, key), {
      error: (e) => this.toast.error(e),
      late: (r) => this.toast.success(`${this.i18n.t('payments.collect.success')} · ${this.i18n.t('payments.collect.receiptNo')} ${r.receiptNo}`),
    });
  }

  printReceipt() {
    const r = this.result();
    if (r) window.open(`/print/receipt/${r.paymentId}`, '_blank', 'noopener');
  }

  /** Reset for the next student; a new collection gets a new idempotency key. */
  another() {
    if (!this.submission.next()) return;
    this.student.set(null);
    this.form.reset({ amount: '', method: this.methods()[0]?.value ?? 'cash', reference: '', paymentDate: cairoTodayDate(), notes: '' });
  }

  /** Cancel / Close / Esc / backdrop. Refused while a payment is being sent; returns the last recorded payment. */
  close() {
    if (!this.submission.canClose()) return;
    this.ref.close(this.submission.closeValue());
  }
}
