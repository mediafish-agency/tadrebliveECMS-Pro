import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiCalendar, TuiDropdown, TuiIcon, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiInputDate, TuiSkeleton } from '@taiga-ui/kit';
import { firstValueFrom } from 'rxjs';
import { SAAS_AGING_BUCKETS, SUBSCRIPTION_STATE_OPTIONS, cairoToday, type SaasAgingBucket, type SaasAgingReport } from '@ecms/shared';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '../../../core/i18n/i18n.service';
import { PageHeader } from '../../../core/ui/page-header';
import { EmptyState } from '../../../shared/ui/empty-state';
import { StatusBadge } from '../../../shared/ui/status-badge';
import { SaasMoneyPipe, formatSaasMoney } from '../../subscription/billing-money';
import { ADMIN_TID } from '../admin-tid';
import { BillingApi } from './billing-api';
import { AGING_TONE } from './billing-view';

/**
 * /admin/billing/aging «أعمار الديون» (GET API.platform.billing.aging?asOf; `saas-invoice:read`): the open invoices of the
 * current environment by days past their due date — one tile per bucket (current, 1–30, 31–60, 61–90, 90+; count and
 * amount due), then every invoice with its center, due date, days overdue and the subscription's state. OWNER: W4.
 * Cart payments (W2): in cart mode the live ORDERS past their due date are listed too, each row tagged «فاتورة» or
 * «طلب» and linked to its own detail.
 */
@Component({
  selector: 'ecms-billing-aging-page',
  imports: [ReactiveFormsModule, RouterLink, TranslocoPipe, TuiButton, TuiCalendar, TuiDropdown, TuiIcon, TuiInputDate, TuiLabel, TuiSkeleton, TuiTextfield,
    PageHeader, EmptyState, StatusBadge, SaasMoneyPipe, ...I18N_PIPES],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page enter" [attr.data-testid]="TID.aging">
      <ecms-page-header [title]="'platform.billing.nav.aging' | transloco" [subtitle]="'platform.billing.aging.subtitle' | transloco">
        <tui-textfield class="asof">
          <label tuiLabel>{{ 'platform.billing.aging.asOf' | transloco }}</label>
          <input tuiInputDate [formControl]="asOf" />
          <tui-calendar *tuiDropdown />
        </tui-textfield>
      </ecms-page-header>

      @if (failed()) {
        <div class="card"><ecms-empty-state icon="cloud-off" [title]="'errors.generic' | transloco" message="">
          <button tuiButton type="button" appearance="secondary" size="m" (click)="load()">{{ 'common.retry' | transloco }}</button>
        </ecms-empty-state></div>
      } @else {
        @let r = report();
        <div class="buckets stagger" role="list">
          @for (b of buckets; track b) {
            @let x = bucket(b);
            <div class="bucket card" role="listitem" [attr.data-tone]="tone[b]" [attr.data-bucket]="b">
              <span class="b-label">{{ 'platform.billing.aging.buckets.' + b | transloco }}</span>
              @if (r) {
                <span class="b-amount">{{ x.amount | saasMoney }}</span>
                <span class="b-count">{{ 'platform.billing.aging.count' | transloco: { n: (x.count | num) } }}</span>
              } @else { <span class="b-amount" [tuiSkeleton]="true">0,000</span> }
            </div>
          }
        </div>

        <section class="card flush">
          <header class="section-header pad"><span class="section-icon"><tui-icon icon="@tui.list-ordered" /></span>
            <div><h2>{{ 'platform.billing.aging.rows' | transloco }}</h2>
              @if (r) { <div class="hint">{{ 'platform.billing.aging.total' | transloco: { amount: money(total()) } }}</div> }</div></header>
          @if (r && !r.rows.length) {
            <div class="pad-b"><div class="notice ok"><tui-icon icon="@tui.circle-check" /><span>{{ 'platform.billing.aging.none' | transloco }}</span></div></div>
          } @else if (r) {
            <div class="table-wrap">
              <table class="simple">
                <thead><tr>
                  <th scope="col">{{ 'platform.billing.cols.document' | transloco }}</th><th scope="col">{{ 'platform.billing.cols.center' | transloco }}</th>
                  <th scope="col">{{ 'platform.billing.cols.dueDate' | transloco }}</th><th scope="col" class="n">{{ 'platform.billing.cols.overdue' | transloco }}</th>
                  <th scope="col" class="n">{{ 'platform.billing.cols.residual' | transloco }}</th><th scope="col">{{ 'platform.billing.cols.subscription' | transloco }}</th>
                </tr></thead>
                <tbody>
                  @for (row of r.rows; track row.source + ':' + (row.invoiceId ?? row.orderId)) {
                    <tr [attr.data-bucket]="row.bucket" [attr.data-source]="row.source">
                      <td class="doc">
                        <a class="link" [routerLink]="[row.source === 'order' ? '/m/saas-order' : '/m/saas-invoice', row.source === 'order' ? row.orderId : row.invoiceId]"><bdi dir="ltr">{{ row.number }}</bdi></a>
                        <span class="tag" [attr.data-source]="row.source">{{ 'platform.billing.aging.sources.' + row.source | transloco }}</span>
                      </td>
                      <td><a class="link" [routerLink]="['/m/tenant', row.tenantId]"><bdi class="trunc">{{ row.tenantName }}</bdi></a></td>
                      <td>{{ row.dueDate | appDate }}</td>
                      <td class="n" [attr.data-tone]="tone[row.bucket]">{{ row.daysOverdue > 0 ? (row.daysOverdue | num) : '—' }}</td>
                      <td class="n">{{ row.amountResidual | saasMoney }}</td>
                      <td><ecms-status-badge [value]="row.subscriptionState" [options]="stateOptions" /></td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          } @else { <div class="pad-b"><span class="sk" [tuiSkeleton]="true">—</span></div> }
        </section>
      }
    </div>
  `,
  styles: `
    :host { display: block; }
    .asof { inline-size: 200px; }
    .buckets { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: var(--ecms-space-3); }
    .bucket { display: flex; flex-direction: column; gap: 4px; padding: var(--ecms-space-4); border-block-start: 3px solid var(--ecms-border); }
    .bucket[data-tone='ok'] { border-block-start-color: var(--ecms-ok); }
    .bucket[data-tone='info'] { border-block-start-color: var(--ecms-info); }
    .bucket[data-tone='warn'] { border-block-start-color: var(--ecms-warn); }
    .bucket[data-tone='bad'] { border-block-start-color: var(--ecms-bad); }
    .b-label { font: var(--ecms-font-label); color: var(--ecms-text-2); }
    .b-amount { font: var(--ecms-font-heading); font-size: 20px; font-weight: 600; font-variant-numeric: tabular-nums; }
    .b-count { color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    .card.flush { gap: 0; }
    .pad { padding: var(--ecms-space-5) var(--ecms-space-5) var(--ecms-space-4); margin: 0; }
    .pad-b { padding: 0 var(--ecms-space-5) var(--ecms-space-5); }
    .sk { display: block; block-size: 120px; border-radius: var(--ecms-radius-s); }
    .n { text-align: end; font-variant-numeric: tabular-nums; white-space: nowrap; }
    td[data-tone='warn'] { color: var(--ecms-warn); font-weight: 600; }
    td[data-tone='bad'] { color: var(--ecms-bad); font-weight: 600; }
    .link { color: var(--ecms-link); text-decoration: none; } .link:hover { text-decoration: underline; }
    .doc { white-space: nowrap; }
    .tag { display: inline-block; margin-inline-start: var(--ecms-space-2); padding: 0 6px; border-radius: var(--ecms-radius-s); font: var(--ecms-font-caption);
      color: var(--ecms-text-2); background: var(--ecms-surface-2); border: 1px solid var(--ecms-border); }
    .tag[data-source='order'] { color: var(--ecms-info); border-color: currentColor; background: transparent; }
    @media (max-width: 959.98px) { .buckets { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
    @media (max-width: 599.98px) { .buckets { grid-template-columns: repeat(2, minmax(0, 1fr)); } .asof { inline-size: 100%; } }
  `,
})
export class BillingAgingPage {
  protected readonly TID = ADMIN_TID;
  protected readonly buckets = SAAS_AGING_BUCKETS;
  protected readonly tone = AGING_TONE;
  protected readonly stateOptions = SUBSCRIPTION_STATE_OPTIONS;
  protected readonly today = cairoToday();
  private api = inject(BillingApi);
  private i18n = inject(I18nService);
  readonly asOf = new FormControl<string | null>(this.today);
  readonly report = signal<SaasAgingReport | null>(null);
  readonly failed = signal(false);
  protected readonly total = computed(() => (this.report()?.buckets ?? []).reduce((s, b) => s + b.amount, 0));

  constructor() {
    this.asOf.valueChanges.subscribe(() => void this.load());
    void this.load();
  }

  async load(): Promise<void> {
    this.failed.set(false);
    this.report.set(null);
    try {
      this.report.set(await firstValueFrom(this.api.aging(this.asOf.value || null)));
    } catch {
      this.failed.set(true);
    }
  }

  protected bucket(b: SaasAgingBucket): { count: number; amount: number } {
    return this.report()?.buckets.find((x) => x.bucket === b) ?? { count: 0, amount: 0 };
  }

  protected money(n: number): string {
    return formatSaasMoney(n, this.i18n.lang(), this.i18n.numerals());
  }
}
