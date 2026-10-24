import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiIcon } from '@taiga-ui/core';
import { TuiBadge, TuiStatus } from '@taiga-ui/kit';
import { TID, type SaasInvoiceDto } from '@ecms/shared';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { I18N_PIPES, ltrNumber } from '../../core/i18n/pipes';
import { SaasMoneyPipe } from './billing-money';
import { INVOICE_STATE_TONE } from './billing.view';

/**
 * «الفواتير» of «اشتراك المركز» (the newest 24 of SaasCenterBillingView.invoices): number, kind, period, amount VAT
 * included, the state chip (with its word), the paid / due date, the PDF (Odoo's portal link, opened in a new tab).
 * A table on wide screens; on a phone every row stacks into a small card (the cells carry their own labels).
 * Phase 10: an invoice of more than its plan's one line names its lines under the kind («باقة التعلّم · مساحة تعلّم
 * إضافية 5 جيجابايت × 2»).
 */
@Component({
  selector: 'ecms-invoices-list',
  imports: [TranslocoPipe, TuiBadge, TuiIcon, TuiStatus, SaasMoneyPipe, ...I18N_PIPES],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="card flush" [attr.data-testid]="TID.subscription.invoices">
      <header class="section-header pad">
        <span class="section-icon"><tui-icon icon="@tui.files" /></span>
        <div><h2>{{ 'subscription.invoices.title' | transloco }}</h2><div class="hint">{{ 'subscription.invoices.hint' | transloco }}</div></div>
      </header>
      <div class="table-wrap">
        <table class="simple inv">
          <thead>
            <tr>
              <th scope="col">{{ 'subscription.invoices.number' | transloco }}</th>
              <th scope="col">{{ 'subscription.invoices.period' | transloco }}</th>
              <th scope="col" class="amt">{{ 'subscription.invoices.amount' | transloco }}</th>
              <th scope="col">{{ 'subscription.invoices.state' | transloco }}</th>
              <th scope="col">{{ 'subscription.invoices.date' | transloco }}</th>
              <th scope="col"><span class="sr">{{ 'subscription.invoice.pdf' | transloco }}</span></th>
            </tr>
          </thead>
          <tbody>
            @for (inv of invoices(); track inv.ref) {
              <tr [attr.data-testid]="TID.subscription.invoiceRow(inv.ref)" [attr.data-state]="inv.state">
                <td class="no" [attr.data-label]="'subscription.invoices.number' | transloco">
                  <bdi dir="ltr" class="num">{{ inv.number }}</bdi>
                  <span class="kind">{{ 'subscription.kinds.' + inv.kind | transloco }}</span>
                  @if (linesText(inv); as t) { <span class="kind lines">{{ t }}</span> }
                </td>
                <td [attr.data-label]="'subscription.invoices.period' | transloco">
                  <bdi>{{ 'subscription.invoice.range' | transloco: { from: (inv.periodStart | appDate), to: (inv.periodEnd | appDate) } }}</bdi>
                </td>
                <td class="amt" [attr.data-label]="'subscription.invoices.amount' | transloco">{{ inv.amountTotal ?? inv.amountGross | saasMoney }}</td>
                <td [attr.data-label]="'subscription.invoices.state' | transloco">
                  <span tuiBadge tuiStatus size="s" [appearance]="tone[inv.state]">{{ 'subscription.invoiceStates.' + inv.state | transloco }}</span>
                </td>
                <td class="date" [attr.data-label]="'subscription.invoices.date' | transloco">
                  @if (inv.state === 'paid' && inv.paidAt) { {{ 'subscription.invoices.paidOn' | transloco: { date: (inv.paidAt | appDate) } }} }
                  @else if (inv.state === 'open' || inv.state === 'pending') { {{ 'subscription.invoices.dueOn' | transloco: { date: (inv.dueDate | appDate) } }} }
                  @else { {{ inv.invoiceDate | appDate }} }
                </td>
                <td class="pdf">
                  @if (inv.pdfUrl) {
                    <!-- named by what it shows, then the invoice for a screen reader (WCAG 2.5.3, axe label-content-name-mismatch:
                         axe 4.14 drops a name's parenthesized words, so an aria-label «الفاتورة (PDF) …» no longer contained «PDF») -->
                    <a class="pdf-link" [href]="inv.pdfUrl" target="_blank" rel="noopener noreferrer" [attr.data-testid]="TID.subscription.invoicePdf(inv.ref)">
                      <tui-icon icon="@tui.file-down" />PDF<span class="sr"> {{ 'subscription.invoice.pdfOf' | transloco: { number: inv.number } }}</span>
                    </a>
                  }
                </td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    </section>
  `,
  styles: `
    :host { display: block; }
    .pad { padding: var(--ecms-space-5) var(--ecms-space-5) 0; }
    .inv td { vertical-align: middle; }
    .num { font-variant-numeric: tabular-nums; font-weight: 500; }
    .no { white-space: nowrap; }
    .kind { display: block; color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    .kind.lines { white-space: normal; max-inline-size: 22rem; }
    .amt { font-variant-numeric: tabular-nums; white-space: nowrap; }
    .date { color: var(--ecms-text-2); white-space: nowrap; }
    .pdf { text-align: end; }
    .pdf-link {
      display: inline-flex; align-items: center; gap: 4px; color: var(--ecms-link); text-decoration: none; font-weight: 500; position: relative;
      tui-icon { font-size: 16px; }
      &:hover { text-decoration: underline; }
      &:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: 2px; border-radius: 4px; }
      &::after { content: ''; position: absolute; inset: 50% auto auto 50%; inline-size: 44px; block-size: 44px; transform: translate(-50%, -50%); }
    }
    .sr { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
    @media (max-width: 599.98px) {
      .pad { padding: var(--ecms-space-4) var(--ecms-space-4) 0; }
      .inv thead { display: none; }
      .inv, .inv tbody { display: block; }
      .inv tr {
        display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 6px var(--ecms-space-3); padding: var(--ecms-space-3) var(--ecms-space-4);
        border-block-end: 1px solid var(--ecms-border);
      }
      .inv tr:last-child { border-block-end: 0; }
      .inv tbody tr:hover > :first-child { box-shadow: none; }
      .inv td { display: block; padding: 0; border: 0; }
      .inv td.no { grid-column: 1; }
      .inv td.amt { grid-column: 2; grid-row: 1; text-align: end; font-weight: 600; }
      .inv td:nth-child(2) { grid-column: 1 / -1; color: var(--ecms-text-2); font: var(--ecms-font-caption); }
      .inv td:nth-child(4) { grid-column: 1; }
      .inv td.date { grid-column: 1; font: var(--ecms-font-caption); }
      .inv td.pdf { grid-column: 2; grid-row: 3 / span 2; align-self: center; }
    }
  `,
})
export class InvoicesList {
  protected readonly TID = TID;
  protected readonly tone = INVOICE_STATE_TONE;
  readonly invoices = input.required<readonly SaasInvoiceDto[]>();
  private readonly i18n = inject(I18nService);

  /** the lines' names when the invoice is more than its plan's one line */
  protected linesText(inv: SaasInvoiceDto): string | null {
    const lines = inv.lines ?? [];
    if (lines.length < 2 && !lines.some((l) => l.prorated)) return null;
    return lines.map((l) => (l.quantity > 1 ? this.i18n.t('subscription.plans.lines.qty', { name: this.i18n.l(l.name), n: ltrNumber(String(l.quantity)) }) : this.i18n.l(l.name))).join(' · ');
  }
}
