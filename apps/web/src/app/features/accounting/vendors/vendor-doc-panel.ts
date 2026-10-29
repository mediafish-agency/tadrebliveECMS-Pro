import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, input, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { HttpClient } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { of } from 'rxjs';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiNotification } from '@taiga-ui/core';
import { API, TID, canVoidVendorBill, canVoidVendorPayment, type VendorBillDto, type VendorPaymentDto } from '@ecms/shared';
import { AuthService } from '../../../core/auth/auth.service';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { EcmsDialogs } from '../../../core/ui/dialogs';
import { FormStore } from '../../../engine/form/form-store';
import { encodeJson } from '../../../engine/domain/url-state';
import { ACC_STYLES } from '../acc-ui';
import { AccountingApi } from '../accounting-api';
import { VoidDocDialog, type VoidDocData } from '../docs/void-doc.dialog';

type Kind = 'vendor-bill' | 'vendor-payment';

/**
 * «التفاصيل» of a vendor bill's / payment's record page (the engine form extension of `vendor-bill` / `vendor-payment`,
 * features/form-extensions.ts): a bill's lines or goods receipts (received value, price variance) and the payments on it,
 * its invoice photo; a payment's treasury, shift and the bills it paid (and its advance); «إلغاء» with a reason
 * (vendor-bill:delete / vendor-payment:delete), its journal entries, the vendor's page. Never a teacher-limited user.
 */
@Component({
  selector: 'ecms-acc-vendor-doc-panel',
  imports: [RouterLink, TranslocoDirective, TuiButton, TuiNotification, ...I18N_PIPES],
  providers: [provideTranslocoScope('accounting')],
  template: `
    <div class="panel" *transloco="let t" [attr.data-testid]="TID.acc.vendorDocPanel">
      @if (bill(); as b) {
        <p class="state" [class.bad]="b.state === 'void'" [attr.data-testid]="TID.acc.vendorDocState">
          {{ b.state === 'void' ? t('accounting.vendorDoc.void') : b.open > 0 ? t('accounting.vendorDoc.open', { amount: (b.open | money) }) : t('accounting.vendorDoc.paid') }}</p>
        <div class="actions">
          <a tuiButton appearance="secondary" size="s" iconStart="@tui.truck" [routerLink]="['/accounting/vendors', b.vendorId]" [attr.data-testid]="TID.acc.vendorDocVendor">
            <bdi>{{ b.vendorName }}</bdi></a>
          @if (b.state === 'posted' && b.open > 0 && canPay()) {
            <a tuiButton appearance="accent" size="s" iconStart="@tui.banknote-arrow-up" routerLink="/accounting/vendor-payments/new" [queryParams]="{ vendorId: b.vendorId, billId: b.id }">
              {{ t('accounting.vendors.pay') }}</a>
          }
          @if (b.state === 'posted' && canVoid()) {
            <button tuiButton type="button" appearance="flat" size="s" iconStart="@tui.circle-x" (click)="voidIt(b.no)" [attr.data-testid]="TID.acc.vendorDocVoid">{{ t('accounting.doc.void') }}</button>
          }
          @if (canSeeJournal()) {
            <a tuiButton appearance="flat" size="s" iconStart="@tui.book-open-text" routerLink="/m/acc-entry" [queryParams]="entriesQuery(b.no)" [attr.data-testid]="TID.acc.vendorDocEntry">
              {{ t('accounting.doc.entries') }}</a>
          }
        </div>
        @if (b.lines.length) {
          <table class="rep" [attr.data-testid]="TID.acc.vendorDocLines">
            <thead><tr><th>{{ t('accounting.common.account') }}</th><th class="n">{{ t('accounting.common.amount') }}</th></tr></thead>
            <tbody>
              @for (l of b.lines; track $index) {
                <tr><td><bdi dir="ltr" class="num code">{{ l.code }}</bdi>&ngsp;<bdi>{{ l.name }}</bdi>@if (l.memo) { <br /><small><bdi>{{ l.memo }}</bdi></small> }</td>
                  <td class="n">{{ l.amount | money }}</td></tr>
              }
            </tbody>
          </table>
        }
        @if (b.receipts.length) {
          <table class="rep" [attr.data-testid]="TID.acc.vendorDocLines">
            <thead><tr><th>{{ t('accounting.vendorDoc.receipt') }}</th><th class="n">{{ t('accounting.bill.received') }}</th></tr></thead>
            <tbody>
              @for (r of b.receipts; track r.id) {
                <tr><td><a [routerLink]="['/m/inv-receipt', r.id]"><bdi dir="ltr" class="num">{{ r.no }}</bdi></a> · {{ r.date | appDate }}</td><td class="n">@if (r.grni !== null) { {{ r.grni | money }} }</td></tr>
              }
            </tbody>
            <tfoot>
              @if (b.grni !== null) { <tr><th>{{ t('accounting.bill.received') }}</th><th class="n">{{ b.grni | money }}</th></tr> }
              @if (b.variance) { <tr><th>{{ b.variance > 0 ? t('accounting.bill.varianceUp') : t('accounting.bill.varianceDown') }}</th><th class="n">{{ abs(b.variance) | money }}</th></tr> }
            </tfoot>
          </table>
        }
        <h3 class="card-title">{{ t('accounting.vendorDoc.payments') }}</h3>
        @if (!b.allocations.length) { <p class="muted">{{ t('accounting.vendorDoc.noPayments') }}</p> } @else {
          <ul class="list" [attr.data-testid]="TID.acc.vendorDocAllocations">
            @for (a of b.allocations; track a.paymentId) {
              <li><a [routerLink]="['/m/vendor-payment', a.paymentId]"><bdi dir="ltr" class="num">{{ a.paymentNo }}</bdi></a> · {{ a.date | appDate }} · {{ a.amount | money }}</li>
            }
          </ul>
        }
        @if (attachmentUrl(); as url) {
          <figure class="attachment" [attr.data-testid]="TID.acc.vendorDocAttachment">
            @if (attachmentType() === 'application/pdf') {
              <a tuiButton appearance="secondary" size="s" iconStart="@tui.file-text" [href]="url" target="_blank" rel="noopener">{{ t('accounting.doc.openAttachment') }}</a>
            } @else {
              <a [href]="url" target="_blank" rel="noopener"><img [src]="url" [alt]="t('accounting.doc.attachment')" /></a>
            }
          </figure>
        }
      } @else if (payment(); as p) {
        <p class="state" [class.bad]="p.state === 'void'" [attr.data-testid]="TID.acc.vendorDocState">
          {{ p.state === 'void' ? t('accounting.vendorDoc.void') : t('accounting.vendorDoc.paidFrom', { treasury: p.treasuryName }) }}
          @if (p.shiftNo) { · <bdi dir="ltr" class="num">{{ p.shiftNo }}</bdi> }</p>
        <div class="actions">
          <a tuiButton appearance="secondary" size="s" iconStart="@tui.truck" [routerLink]="['/accounting/vendors', p.vendorId]" [attr.data-testid]="TID.acc.vendorDocVendor">
            <bdi>{{ p.vendorName }}</bdi></a>
          @if (p.state === 'posted' && canVoid()) {
            <button tuiButton type="button" appearance="flat" size="s" iconStart="@tui.circle-x" (click)="voidIt(p.no, p.ownerSide)" [attr.data-testid]="TID.acc.vendorDocVoid">{{ t('accounting.doc.void') }}</button>
          }
          @if (canSeeJournal()) {
            <a tuiButton appearance="flat" size="s" iconStart="@tui.book-open-text" routerLink="/m/acc-entry" [queryParams]="entriesQuery(p.no)" [attr.data-testid]="TID.acc.vendorDocEntry">
              {{ t('accounting.doc.entries') }}</a>
          }
        </div>
        <h3 class="card-title">{{ t('accounting.vendorDoc.billsPaid') }}</h3>
        @if (!p.allocations.length) { <p class="muted">{{ t('accounting.vendorDoc.noBills') }}</p> } @else {
          <ul class="list" [attr.data-testid]="TID.acc.vendorDocAllocations">
            @for (a of p.allocations; track a.billId) {
              <li><a [routerLink]="['/m/vendor-bill', a.billId]"><bdi dir="ltr" class="num">{{ a.billNo }}</bdi></a> · {{ a.dueDate | appDate }} · {{ a.amount | money }}</li>
            }
          </ul>
        }
        @if (p.state === 'posted' && p.unallocated > 0) {
          <div tuiNotification appearance="info" size="s" icon="@tui.info">{{ t('accounting.pay.advance', { amount: (p.unallocated | money) }) }}</div>
        }
      } @else if (failed()) {
        <div tuiNotification appearance="negative" size="s" icon="@tui.cloud-off">{{ t('accounting.common.loadFailed') }}</div>
      }
    </div>
  `,
  styles: [ACC_STYLES, `
    .panel { display: flex; flex-direction: column; gap: var(--ecms-space-3); }
    .state { margin: 0; font-weight: 700; }
    .list { margin: 0; padding-inline-start: 18px; display: flex; flex-direction: column; gap: 4px; }
    .attachment { margin: 0; }
    .attachment img { max-inline-size: min(100%, 28rem); max-block-size: 24rem; border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m); }
    .code { color: var(--ecms-text-2); }
    .actions { justify-content: flex-start; }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VendorDocActions {
  private api = inject(AccountingApi);
  private http = inject(HttpClient);
  private auth = inject(AuthService);
  private dialogs = inject(EcmsDialogs);
  private destroyRef = inject(DestroyRef);
  private store = inject(FormStore, { optional: true });
  protected readonly TID = TID;
  protected readonly abs = Math.abs;

  readonly kind = input.required<Kind>();
  readonly recordId = input.required<number>();
  private readonly version = signal(0);

  protected readonly billRes = rxResource({
    params: () => (this.kind() === 'vendor-bill' ? { id: this.recordId(), v: this.version() } : undefined),
    stream: ({ params }) => this.api.vendorBillOf(params.id),
  });
  protected readonly payRes = rxResource({
    params: () => (this.kind() === 'vendor-payment' ? { id: this.recordId(), v: this.version() } : undefined),
    stream: ({ params }) => this.api.vendorPaymentOf(params.id),
  });
  readonly bill = computed<VendorBillDto | null>(() => (this.billRes.hasValue() ? this.billRes.value() : null));
  readonly payment = computed<VendorPaymentDto | null>(() => (this.payRes.hasValue() ? this.payRes.value() : null));
  readonly failed = computed(() => !!this.billRes.error() || !!this.payRes.error());
  readonly canVoid = computed(() => (this.kind() === 'vendor-bill' ? canVoidVendorBill(this.auth.user()) : canVoidVendorPayment(this.auth.user())));
  readonly canPay = computed(() => this.auth.can('vendor-payment:create'));
  readonly canSeeJournal = computed(() => this.auth.can('acc-entry:read'));
  readonly entriesQuery = (no: string) => ({ q: encodeJson([{ kind: 'field', field: 'sourceRef', values: [{ value: no, label: no, op: 'ilike' }] }]) });

  /** the invoice's photo / PDF as a blob URL (the API needs the sign-in header) */
  protected readonly attachment = rxResource({
    params: () => (this.bill()?.attachmentId ? { id: this.bill()!.attachmentId! } : undefined),
    stream: ({ params }) => (params ? this.http.get(API.acc.attachment(params.id), { responseType: 'blob' }) : of(null)),
  });
  private lastUrl: string | null = null;
  readonly attachmentUrl = computed(() => {
    const b = this.attachment.hasValue() ? this.attachment.value() : null;
    if (!b) return null;
    if (this.lastUrl) URL.revokeObjectURL(this.lastUrl);
    this.lastUrl = URL.createObjectURL(b);
    return this.lastUrl;
  });
  readonly attachmentType = computed(() => (this.attachment.hasValue() ? this.attachment.value()?.type ?? null : null));

  constructor() {
    this.destroyRef.onDestroy(() => {
      if (this.lastUrl) URL.revokeObjectURL(this.lastUrl);
    });
  }

  async voidIt(no: string, ownerSide = false) {
    const r = await this.dialogs.open<boolean | undefined, VoidDocData>(VoidDocDialog, {
      data: { kind: this.kind(), id: this.recordId(), no, pending: false, ownerSide }, size: 's', closable: false, destroyRef: this.destroyRef,
    });
    if (r) {
      this.version.update((v) => v + 1);
      void this.store?.reload().catch(() => undefined);
    }
  }
}

/** «التفاصيل» of a vendor bill's record page. */
@Component({
  selector: 'ecms-acc-vendor-bill-panel',
  imports: [VendorDocActions],
  template: `<ecms-acc-vendor-doc-panel kind="vendor-bill" [recordId]="recordId()" />`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VendorBillPanel {
  readonly recordId = input.required<number>();
}

/** «التفاصيل» of a vendor payment's record page. */
@Component({
  selector: 'ecms-acc-vendor-payment-panel',
  imports: [VendorDocActions],
  template: `<ecms-acc-vendor-doc-panel kind="vendor-payment" [recordId]="recordId()" />`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VendorPaymentPanel {
  readonly recordId = input.required<number>();
}
