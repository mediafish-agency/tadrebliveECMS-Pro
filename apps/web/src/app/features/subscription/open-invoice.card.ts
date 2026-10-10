import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiBadge, TuiButtonLoading, TuiStatus } from '@taiga-ui/kit';
import { TID, type SaasCenterBillingView, type SaasInvoiceDto } from '@ecms/shared';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { CopyButton } from '../../core/ui/copy-button';
import { SAAS_VAT_PCT, SaasMoneyPipe } from './billing-money';
import { CenterBillingStore } from './billing.store';
import { INVOICE_STATE_TONE, periodChangeable } from './billing.view';
import { SubscriptionActions } from './subscription.actions';

/**
 * «987 654 321»: a Pay-at-Fawry reference in groups of three for reading it out at the outlet (copied without spaces);
 * a lone last digit joins the group before it («987 654 3210»). Anything but digits is shown as it came.
 */
export function groupReference(ref: string): string {
  const s = ref.replace(/\s+/g, '');
  if (!/^\d{7,}$/.test(s)) return s;
  const groups = s.match(/\d{1,3}/g)!;
  if (groups.length > 1 && groups[groups.length - 1]!.length === 1) groups.splice(-2, 2, groups[groups.length - 2]! + groups[groups.length - 1]!);
  return groups.join(' ');
}

/**
 * The one pending / open invoice of «اشتراك المركز» (SaasCenterBillingView.openInvoice): the amount due VAT included,
 * the period and the due date, then by its state —
 *  - pending: «جارٍ إصدار الفاتورة…» (Odoo has not posted it yet) + «تحديث حالة الدفع»;
 *  - a pending Pay-at-Fawry reference: the number (LTR, copy), «صالح حتى …», «تحديث حالة الدفع» and «إلغاء الرقم
 *    المرجعي والدفع بالبطاقة»; another pending method (wallet, 3DS): «قيد التأكيد» + cancel;
 *  - payable: «الدفع الآن» (the pay page, top-level) + «تحديث حالة الدفع»;
 *  - otherwise: «لا يمكن دفع هذه الفاتورة عبر الإنترنت الآن» + «التواصل معنا».
 * The PDF (Odoo's portal link, the owner's own) and, before payment, «تغيير دورة الدفع».
 */
@Component({
  selector: 'ecms-open-invoice-card',
  imports: [TranslocoPipe, TuiBadge, TuiButton, TuiButtonLoading, TuiIcon, TuiStatus, CopyButton, SaasMoneyPipe, ...I18N_PIPES],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let inv = invoice();
    <section class="card invoice" [attr.data-testid]="TID.subscription.openInvoice" [attr.data-state]="inv.state" [attr.data-ref]="inv.ref">
      <header class="section-header">
        <span class="section-icon"><tui-icon icon="@tui.receipt-text" /></span>
        <div class="head-text">
          <h2>{{ titleKey() | transloco }}</h2>
          <div class="hint"><bdi dir="ltr" class="num">{{ inv.number }}</bdi> · {{ 'subscription.kinds.' + inv.kind | transloco }}</div>
        </div>
        <span tuiBadge tuiStatus size="m" [appearance]="tone()" [attr.data-invoice-state]="inv.state">{{ 'subscription.invoiceStates.' + inv.state | transloco }}</span>
      </header>

      <div class="facts">
        <div class="due">
          <span class="d-label">{{ 'subscription.invoice.amountDue' | transloco }}</span>
          <span class="d-amount">{{ amountDue() | saasMoney }}</span>
          <span class="d-note">{{ 'subscription.vatIncluded' | transloco: { pct: (vatPct | num: 0 : 'percent') } }}</span>
        </div>
        <dl class="kv">
          <dt>{{ 'subscription.invoice.period' | transloco }}</dt>
          <dd><bdi>{{ 'subscription.invoice.range' | transloco: { from: (inv.periodStart | appDate), to: (inv.periodEnd | appDate) } }}</bdi> · {{ 'subscription.periods.' + inv.period | transloco }}</dd>
          <dt>{{ 'subscription.invoice.dueDate' | transloco }}</dt>
          <dd>{{ inv.dueDate | appDate }}</dd>
          @if (partial()) {
            <dt>{{ 'subscription.invoice.total' | transloco }}</dt>
            <dd>{{ inv.amountTotal ?? inv.amountGross | saasMoney }}</dd>
          }
        </dl>
      </div>

      @if (billing().environment === 'test') {
        <div class="notice env" [attr.data-testid]="TID.subscription.testEnvironment">
          <tui-icon icon="@tui.flask-conical" /><span>{{ 'subscription.testEnvironmentHint' | transloco }}</span>
        </div>
      }

      @if (inv.pendingReference; as pr) {
        <div class="reference" [attr.data-testid]="TID.subscription.reference" [attr.data-method]="pr.method">
          @if (pr.method === 'pay_at_fawry' && pr.reference) {
            <div class="ref-head"><tui-icon icon="@tui.store" /><strong>{{ 'subscription.reference.title' | transloco }}</strong></div>
            <p class="ref-text">{{ 'subscription.reference.body' | transloco }}</p>
            <div class="ref-number">
              <span class="ref-label">{{ 'subscription.reference.number' | transloco }}</span>
              <bdi dir="ltr" class="ref-value" [attr.data-testid]="TID.subscription.referenceNumber">{{ grouped(pr.reference) }}</bdi>
              <ecms-copy-button [value]="pr.reference" />
            </div>
          } @else {
            <div class="ref-head"><tui-icon icon="@tui.hourglass" /><strong>{{ 'subscription.reference.pendingTitle' | transloco }}</strong></div>
            <p class="ref-text">{{ 'subscription.reference.pendingBody' | transloco: { method: ('subscription.methods.' + pr.method | transloco) } }}</p>
          }
          @if (pr.expiresAt) {
            <p class="ref-exp"><tui-icon icon="@tui.clock" />{{ 'subscription.reference.expires' | transloco: { at: (pr.expiresAt | appDate: 'datetime') } }}</p>
          }
          <div class="ref-actions">
            <button tuiButton type="button" appearance="secondary" iconStart="@tui.refresh-cw" [loading]="store.busy() === 'refresh'" [disabled]="busyOther('refresh')"
                    (click)="actions.refresh(inv)" [attr.data-testid]="TID.subscription.refresh">{{ 'subscription.invoice.refresh' | transloco }}</button>
            <button tuiButton type="button" appearance="flat" iconStart="@tui.credit-card" [loading]="store.busy() === 'cancelReference'" [disabled]="busyOther('cancelReference')"
                    (click)="actions.cancelReference(inv)" [attr.data-testid]="TID.subscription.referenceCancel">
              {{ (pr.method === 'pay_at_fawry' ? 'subscription.reference.cancel' : 'subscription.reference.cancelPendingPay') | transloco }}
            </button>
          </div>
        </div>
      } @else if (inv.state === 'pending') {
        <div class="notice">
          <tui-icon icon="@tui.loader" /><span>{{ 'subscription.invoice.issuingNote' | transloco }}</span>
        </div>
        <div class="actions">
          <button tuiButton type="button" appearance="secondary" iconStart="@tui.refresh-cw" [loading]="store.busy() === 'refresh'" [disabled]="busyOther('refresh')"
                  (click)="reload.emit()" [attr.data-testid]="TID.subscription.refresh">{{ 'subscription.invoice.refresh' | transloco }}</button>
        </div>
      } @else if (confirming()) {
        <div class="notice muted"><tui-icon icon="@tui.hourglass" /><span>{{ 'subscription.invoice.confirming' | transloco }}</span></div>
      } @else if (inv.payable) {
        <div class="actions">
          <button tuiButton type="button" appearance="flat" iconStart="@tui.refresh-cw" [loading]="store.busy() === 'refresh'" [disabled]="busyOther('refresh')"
                  (click)="actions.refresh(inv)" [attr.data-testid]="TID.subscription.refresh">{{ 'subscription.invoice.refresh' | transloco }}</button>
          <button tuiButton type="button" appearance="accent" size="l" iconStart="@tui.lock" class="pay"
                  [loading]="store.busy() === 'pay' || actions.leaving()" [disabled]="busyOther('pay')"
                  (click)="actions.pay(inv)" [attr.data-testid]="TID.subscription.pay">{{ 'subscription.invoice.pay' | transloco }}</button>
        </div>
        <p class="secure"><tui-icon icon="@tui.shield-check" />{{ 'subscription.checkout.secure' | transloco }}</p>
      } @else {
        <div class="notice warn"><tui-icon icon="@tui.circle-alert" /><span>{{ 'subscription.invoice.notPayable' | transloco }}</span></div>
        <div class="actions">
          <button tuiButton type="button" appearance="secondary" iconStart="@tui.refresh-cw" [loading]="store.busy() === 'refresh'" [disabled]="busyOther('refresh')"
                  (click)="actions.refresh(inv)" [attr.data-testid]="TID.subscription.refresh">{{ 'subscription.invoice.refresh' | transloco }}</button>
          @if (contactHref(); as href) {
            <a tuiButton appearance="secondary" iconStart="@tui.message-circle" [href]="href" target="_blank" rel="noopener noreferrer">{{ 'subscription.contact' | transloco }}</a>
          }
        </div>
      }

      @if (inv.pdfUrl || changeable()) {
        <div class="links">
          @if (inv.pdfUrl) {
            <a class="link" [href]="inv.pdfUrl" target="_blank" rel="noopener noreferrer" [attr.data-testid]="TID.subscription.invoicePdf(inv.ref)">
              <tui-icon icon="@tui.file-text" />{{ 'subscription.invoice.pdf' | transloco }}
            </a>
          }
          @if (changeable()) {
            <button type="button" class="link" (click)="changePeriod.emit()" [disabled]="!!store.busy() || actions.leaving()" [attr.data-testid]="TID.subscription.changePeriod">
              <tui-icon icon="@tui.repeat" />{{ 'subscription.change.link' | transloco: { period: ('subscription.periods.' + otherPeriod() | transloco) } }}
            </button>
          }
        </div>
      }
    </section>
  `,
  styles: `
    :host { display: block; }
    .invoice { display: flex; flex-direction: column; gap: var(--ecms-space-4); }
    .invoice > .section-header { margin-block-end: 0; flex-wrap: wrap; }
    .head-text { flex: 1 1 14rem; min-inline-size: 0; }
    .num { font-variant-numeric: tabular-nums; }
    .facts { display: flex; flex-wrap: wrap; align-items: flex-start; gap: var(--ecms-space-4) var(--ecms-space-6); }
    .due { display: flex; flex-direction: column; gap: 2px; min-inline-size: 12rem; }
    .d-label { font: var(--ecms-font-label); color: var(--ecms-text-2); }
    .d-amount { font: var(--ecms-font-display); font-weight: 600; font-variant-numeric: tabular-nums; color: var(--ecms-text); }
    .d-note { color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    .facts .kv { flex: 1 1 18rem; min-inline-size: 0; }
    .reference {
      display: flex; flex-direction: column; gap: var(--ecms-space-3); padding: var(--ecms-space-4);
      border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2);
    }
    .ref-head { display: flex; align-items: center; gap: var(--ecms-space-2); color: var(--ecms-text); tui-icon { font-size: 20px; color: var(--ecms-text-2); } }
    .ref-text { margin: 0; color: var(--ecms-text-2); line-height: 1.6; }
    .ref-number { display: flex; align-items: center; flex-wrap: wrap; gap: var(--ecms-space-2) var(--ecms-space-3); }
    .ref-label { font: var(--ecms-font-label); color: var(--ecms-text-2); }
    .ref-value {
      font: var(--ecms-font-display); font-weight: 600; letter-spacing: .06em; font-variant-numeric: tabular-nums; color: var(--ecms-text);
      padding: 4px 12px; border-radius: var(--ecms-radius-s); background: var(--ecms-surface); box-shadow: var(--ecms-elevation-1);
    }
    .ref-exp { display: flex; align-items: center; gap: var(--ecms-space-2); margin: 0; color: var(--ecms-warn); font-weight: 500; tui-icon { font-size: 16px; } }
    .ref-actions, .actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-2); }
    .actions { justify-content: flex-end; }
    .secure { display: flex; align-items: center; justify-content: flex-end; gap: var(--ecms-space-2); margin: 0; color: var(--ecms-text-2); font: var(--ecms-font-caption);
      tui-icon { font-size: 16px; color: var(--ecms-text-3); } }
    .links { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2) var(--ecms-space-5); padding-block-start: var(--ecms-space-3); border-block-start: 1px solid var(--ecms-border); }
    .link {
      display: inline-flex; align-items: center; gap: 6px; padding: 0; border: 0; background: none; cursor: pointer;
      color: var(--ecms-link); font: inherit; text-decoration: none; position: relative;
      tui-icon { font-size: 16px; }
      &:hover { text-decoration: underline; }
      &:disabled { color: var(--ecms-text-3); cursor: default; text-decoration: none; }
      &:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: 2px; border-radius: 4px; }
      &::after { content: ''; position: absolute; inset: 50% auto auto 50%; inline-size: max(100%, 44px); block-size: 44px; transform: translate(-50%, -50%); }
    }
    @media (max-width: 599.98px) {
      .actions { flex-direction: column-reverse; align-items: stretch; }
      .actions > * { inline-size: 100%; }
      .ref-actions > * { flex: 1 1 100%; }
      .secure { justify-content: flex-start; }
    }
  `,
})
export class OpenInvoiceCard {
  protected readonly TID = TID;
  protected readonly vatPct = SAAS_VAT_PCT;
  protected readonly store = inject(CenterBillingStore);
  protected readonly actions = inject(SubscriptionActions);

  readonly invoice = input.required<SaasInvoiceDto>();
  readonly billing = input.required<SaasCenterBillingView>();
  /** the return page is confirming a payment of this invoice: no «الدفع الآن» meanwhile (no second payment) */
  readonly confirming = input(false);
  /** «التواصل معنا» (wa.me), when sales has a number */
  readonly contactHref = input<string | null>(null);
  /** «تغيير دورة الدفع إلى …» was pressed (the page shows the checkout for the other period) */
  readonly changePeriod = output<void>();
  /** a pending invoice: ask the page to reload the billing view */
  readonly reload = output<void>();

  protected readonly tone = computed(() => INVOICE_STATE_TONE[this.invoice().state]);
  protected readonly titleKey = computed(() => {
    const inv = this.invoice();
    if (inv.state === 'pending') return 'subscription.invoice.titleIssuing';
    return inv.kind === 'renewal' ? 'subscription.invoice.titleRenewal' : 'subscription.invoice.title';
  });
  protected readonly amountDue = computed(() => {
    const inv = this.invoice();
    return inv.amountResidual ?? inv.amountTotal ?? inv.amountGross;
  });
  protected readonly partial = computed(() => {
    const inv = this.invoice();
    return inv.amountResidual !== null && inv.amountResidual !== (inv.amountTotal ?? inv.amountGross);
  });
  protected readonly changeable = computed(() => periodChangeable(this.invoice(), this.billing()));
  protected readonly otherPeriod = computed(() => (this.invoice().period === 'month' ? 'year' : 'month'));
  protected readonly grouped = groupReference;

  /** another action than `mine` runs (its own button shows the spinner instead) */
  protected busyOther(mine: string): boolean {
    const b = this.store.busy();
    return (!!b && b !== mine) || this.actions.leaving();
  }
}
