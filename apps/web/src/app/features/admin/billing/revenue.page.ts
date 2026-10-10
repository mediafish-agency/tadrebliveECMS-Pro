import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiDataList, TuiDropdown, TuiIcon, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiChevron, TuiSelect, TuiSkeleton } from '@taiga-ui/kit';
import { firstValueFrom } from 'rxjs';
import { cairoToday, type SaasRevenueReport } from '@ecms/shared';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '../../../core/i18n/i18n.service';
import { PageHeader } from '../../../core/ui/page-header';
import { EmptyState } from '../../../shared/ui/empty-state';
import { KpiCard } from '../../../shared/ui/kpi-card';
import { SaasMoneyPipe, formatSaasMoney } from '../../subscription/billing-money';
import { ADMIN_TID } from '../admin-tid';
import { BillingApi } from './billing-api';
import { barPct, defaultRevenueRange, shiftMonth } from './billing-view';

/** The ranges offered: the last 3 / 6 / 12 / 24 Cairo months up to this one. */
const RANGES = [3, 6, 12, 24] as const;

/**
 * /admin/billing/revenue «الإيرادات» (GET API.platform.billing.revenue; `saas-invoice:read`): by Cairo month of the
 * CURRENT environment — invoiced (count, gross), collected with its VAT split (net = gross ÷ 1.14), credited, paid
 * count — the period's totals as KPI tiles and a bar of each month's collected money. OWNER: W4.
 */
@Component({
  selector: 'ecms-billing-revenue-page',
  imports: [ReactiveFormsModule, TranslocoPipe, TuiButton, TuiChevron, TuiDataList, TuiDropdown, TuiIcon, TuiLabel, TuiSelect, TuiSkeleton, TuiTextfield,
    PageHeader, EmptyState, KpiCard, SaasMoneyPipe, ...I18N_PIPES],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page enter" [attr.data-testid]="TID.revenue">
      <ecms-page-header [title]="'platform.billing.nav.revenue' | transloco" [subtitle]="'platform.billing.revenue.subtitle' | transloco">
        <tui-textfield tuiChevron [stringify]="rangeLabel" class="range">
          <label tuiLabel>{{ 'platform.billing.revenue.range' | transloco }}</label>
          <input tuiSelect [formControl]="months" />
          <tui-data-list *tuiDropdown>@for (n of ranges; track n) { <button tuiOption type="button" [value]="n">{{ rangeLabel(n) }}</button> }</tui-data-list>
        </tui-textfield>
      </ecms-page-header>

      @if (failed()) {
        <div class="card"><ecms-empty-state icon="cloud-off" [title]="'errors.generic' | transloco" message="">
          <button tuiButton type="button" appearance="secondary" size="m" (click)="load()">{{ 'common.retry' | transloco }}</button>
        </ecms-empty-state></div>
      } @else {
        @let r = report();
        @if (r && r.environment === 'test') {
          <div class="notice"><tui-icon icon="@tui.flask-conical" /><span>{{ 'platform.billing.testEnvNote' | transloco }}</span></div>
        }
        <div class="kpis stagger">
          <ecms-kpi-card [label]="'platform.billing.revenue.collected' | transloco" icon="banknote" tone="ok" [value]="r ? money(r.totals.collectedGross) : null"
                         [hint]="r ? ('platform.billing.revenue.paidCount' | transloco: { n: (r.totals.paidCount | num) }) : ''" />
          <ecms-kpi-card [label]="'platform.billing.revenue.net' | transloco" icon="wallet" [value]="r ? money(r.totals.collectedNet) : null"
                         [hint]="'platform.billing.revenue.netHint' | transloco" />
          <ecms-kpi-card [label]="'platform.billing.revenue.vat' | transloco" icon="landmark" [value]="r ? money(r.totals.collectedVat) : null"
                         [hint]="'platform.billing.revenue.vatHint' | transloco" />
          <ecms-kpi-card [label]="'platform.billing.revenue.invoiced' | transloco" icon="receipt-text" [value]="r ? money(r.totals.invoicedGross) : null"
                         [hint]="r ? invoicedHint(r) : ''" />
        </div>

        <section class="card flush">
          <header class="section-header pad"><span class="section-icon"><tui-icon icon="@tui.calendar-range" /></span>
            <div><h2>{{ 'platform.billing.revenue.byMonth' | transloco }}</h2><div class="hint">{{ 'platform.billing.revenue.byMonthHint' | transloco }}</div></div></header>
          @if (!r) {
            <div class="pad-b"><span class="sk" [tuiSkeleton]="true">—</span></div>
          } @else {
            <div class="table-wrap">
              <table class="simple rev">
                <thead><tr>
                  <th scope="col">{{ 'platform.billing.cols.month' | transloco }}</th>
                  <th scope="col" class="n">{{ 'platform.billing.revenue.invoiced' | transloco }}</th>
                  <th scope="col" class="n bar-col">{{ 'platform.billing.revenue.collected' | transloco }}</th>
                  <th scope="col" class="n">{{ 'platform.billing.revenue.vat' | transloco }}</th>
                  <th scope="col" class="n">{{ 'platform.billing.revenue.net' | transloco }}</th>
                  <th scope="col" class="n">{{ 'platform.billing.revenue.credited' | transloco }}</th>
                </tr></thead>
                <tbody>
                  @for (row of rowsDesc(); track row.month) {
                    <tr [attr.data-month]="row.month" [class.empty]="!row.invoiceCount && !row.collectedGross && !row.creditedGross">
                      <th scope="row" class="m">{{ row.month + '-01' | appDate: 'month' }}</th>
                      <td class="n" [attr.data-label]="'platform.billing.revenue.invoiced' | transloco">{{ row.invoicedGross | saasMoney }}<span class="sub">{{ 'platform.billing.revenue.invoiceCount' | transloco: { n: (row.invoiceCount | num) } }}</span></td>
                      <td class="n bar-col" [attr.data-label]="'platform.billing.revenue.collected' | transloco">
                        <span class="bar-val">{{ row.collectedGross | saasMoney }}</span>
                        <span class="bar" aria-hidden="true"><span class="fill" [style.inline-size.%]="pct(row)"></span></span>
                      </td>
                      <td class="n" [attr.data-label]="'platform.billing.revenue.vat' | transloco">{{ row.collectedVat | saasMoney }}</td>
                      <td class="n" [attr.data-label]="'platform.billing.revenue.net' | transloco">{{ row.collectedNet | saasMoney }}</td>
                      <td class="n" [class.warn]="row.creditedGross > 0" [attr.data-label]="'platform.billing.revenue.credited' | transloco">{{ row.creditedGross | saasMoney }}</td>
                    </tr>
                  }
                </tbody>
                <tfoot><tr>
                  <th scope="row">{{ 'platform.billing.revenue.total' | transloco }}</th>
                  <td class="n" [attr.data-label]="'platform.billing.revenue.invoiced' | transloco">{{ r.totals.invoicedGross | saasMoney }}</td>
                  <td class="n" [attr.data-label]="'platform.billing.revenue.collected' | transloco">{{ r.totals.collectedGross | saasMoney }}</td>
                  <td class="n" [attr.data-label]="'platform.billing.revenue.vat' | transloco">{{ r.totals.collectedVat | saasMoney }}</td>
                  <td class="n" [attr.data-label]="'platform.billing.revenue.net' | transloco">{{ r.totals.collectedNet | saasMoney }}</td>
                  <td class="n" [attr.data-label]="'platform.billing.revenue.credited' | transloco">{{ r.totals.creditedGross | saasMoney }}</td>
                </tr></tfoot>
              </table>
            </div>
          }
        </section>
      }
    </div>
  `,
  styles: `
    :host { display: block; }
    .range { flex: none; inline-size: 190px; }
    .kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--ecms-space-3); }
    @media (max-width: 1199.98px) { .kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    .card.flush { gap: 0; }
    .pad { padding: var(--ecms-space-5) var(--ecms-space-5) var(--ecms-space-4); margin: 0; }
    .pad-b { padding: 0 var(--ecms-space-5) var(--ecms-space-5); }
    .sk { display: block; block-size: 160px; border-radius: var(--ecms-radius-s); }
    .rev .n { text-align: end; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .rev .m { font-weight: 500; white-space: nowrap; }
    .rev .sub { display: block; color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    .rev .warn { color: var(--ecms-warn); }
    .bar-col { min-inline-size: 180px; }
    .bar-val { display: block; font-weight: 600; }
    .bar { display: block; block-size: 6px; margin-block-start: 6px; border-radius: 3px; background: var(--ecms-surface-2); overflow: hidden; }
    .fill { display: block; block-size: 100%; border-radius: 3px; background: var(--ecms-ink); min-inline-size: 0; }
    .rev tbody th { background: none; font: var(--ecms-font-body); font-weight: 500; color: var(--ecms-text); }
    .rev tr.empty td, .rev tr.empty th { color: var(--ecms-text-3); }
    .rev tr.empty .bar-val { font-weight: 400; }
    tfoot th, tfoot td { font-weight: 600; border-block-start: 2px solid var(--ecms-border); border-block-end: 0; background: var(--ecms-surface-2); color: var(--ecms-text); }
    @media (max-width: 599.98px) {
      /* a phone: one small card per month (the empty ones left out), the labels inline */
      .rev thead { display: none; }
      .rev, .rev tbody, .rev tfoot { display: block; }
      .rev tr { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--ecms-space-2) var(--ecms-space-3); padding: var(--ecms-space-3) var(--ecms-space-4);
        border-block-end: 1px solid var(--ecms-border); }
      .rev tr.empty { display: none; }
      .rev th, .rev td, .rev td.n { display: block; padding: 0; border: 0; text-align: start; background: none; }
      .rev th[scope='row'] { grid-column: 1 / -1; }
      .rev td::before { content: attr(data-label); display: block; color: var(--ecms-text-3); font: var(--ecms-font-caption); font-weight: 400; }
      .rev .bar-col { grid-column: 1 / -1; min-inline-size: 0; }
      .rev tbody tr:hover > :first-child { box-shadow: none; }
      tfoot tr { background: var(--ecms-surface-2); }
    }
  `,
})
export class BillingRevenuePage {
  protected readonly TID = ADMIN_TID;
  protected readonly ranges = RANGES;
  private api = inject(BillingApi);
  private i18n = inject(I18nService);
  readonly months = new FormControl<number>(12, { nonNullable: true });
  readonly report = signal<SaasRevenueReport | null>(null);
  readonly failed = signal(false);
  /** the newest month first */
  protected readonly rowsDesc = computed(() => [...(this.report()?.rows ?? [])].sort((a, b) => b.month.localeCompare(a.month)));

  protected readonly rangeLabel = (n: unknown): string => this.i18n.t(`platform.billing.revenue.months.${String(n)}`);

  constructor() {
    this.months.valueChanges.subscribe(() => void this.load());
    void this.load();
  }

  async load(): Promise<void> {
    this.failed.set(false);
    this.report.set(null);
    const { to } = defaultRevenueRange(cairoToday());
    try {
      this.report.set(await firstValueFrom(this.api.revenue(shiftMonth(to, -(this.months.value - 1)), to)));
    } catch {
      this.failed.set(true);
    }
  }

  protected money(n: number): string {
    return formatSaasMoney(n, this.i18n.lang(), this.i18n.numerals());
  }

  /** «عدد الفواتير: 3 · إشعارات دائنة: 0 ج.م» */
  protected invoicedHint(r: SaasRevenueReport): string {
    const n = this.i18n.t('platform.billing.revenue.invoiceCount', { n: String(r.totals.invoiceCount) });
    return r.totals.creditedGross > 0 ? `${n} · ${this.i18n.t('platform.billing.revenue.creditedHint', { amount: this.money(r.totals.creditedGross) })}` : n;
  }

  protected pct(row: SaasRevenueReport['rows'][number]): number {
    return barPct(row, this.report()?.rows ?? []);
  }
}
