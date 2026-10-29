import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiCalendar, TuiDropdown, TuiLabel, TuiNotification, TuiTextfield } from '@taiga-ui/core';
import { TuiChip, TuiInputDate, TuiSkeleton } from '@taiga-ui/kit';
import {
  INV_ITEM_KIND_OPTIONS, INV_MOVE_KIND_OPTIONS, INV_REPORTS, TID, cairoToday, canSeeBookSales, canSeeInventory,
  type InvFreeRow, type InvMoveRow, type InvReportKind, type InvSalesRow, type InvStockRow, type SelectionOption,
} from '@ecms/shared';
import { AuthService } from '../../../core/auth/auth.service';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { PageHeader } from '../../../core/ui/page-header';
import { EmptyState } from '../../../shared/ui/empty-state';
import { InventoryApi } from '../inventory-api';

/** The reports with a period (the others are the stock now). */
const PERIOD_KINDS: ReadonlySet<InvReportKind> = new Set(['sales', 'free', 'moves']);
const isKind = (v: unknown): v is InvReportKind => (INV_REPORTS as readonly unknown[]).includes(v);

/**
 * /books/reports?kind= «التقارير» of «الكتب والمذكرات» (inv-item:read): the stock and its value («المخزون الحالي»), the
 * sales of a period (student sales and walk-ins, less returns), the free copies handed over per group, the items at or
 * below their reorder level, and the moves of a period. The cost columns (average cost, value, cost of sales, margin)
 * only show for report:finance (the API sends null otherwise); «المبيعات» itself only for money rights (canSeeBookSales:
 * report:finance, or inv-order:read with the balances — the API answers 403 otherwise). A report holds at most
 * INV_LIMITS.reportRowsMax rows (a note says when there were more).
 */
@Component({
  selector: 'ecms-inv-reports-page',
  imports: [
    FormsModule, RouterLink, TranslocoDirective, TuiButton, TuiCalendar, TuiChip, TuiDropdown, TuiInputDate, TuiLabel, TuiNotification, TuiSkeleton,
    TuiTextfield, PageHeader, EmptyState, ...I18N_PIPES,
  ],
  providers: [provideTranslocoScope('inventory')],
  host: { class: 'ecms-canvas' },
  template: `
    <section class="page enter" *transloco="let t" [attr.data-testid]="TID.inv.reports">
      <ecms-page-header [title]="t('inventory.reports.title')" [subtitle]="t('inventory.reports.subtitle')" />

      @if (!canRead()) {
        <div class="card"><ecms-empty-state icon="ban" [title]="t('inventory.common.notAllowed')" [message]="t('inventory.common.notAllowedHint')" /></div>
      } @else {
        <div class="tabs" role="tablist" [attr.aria-label]="t('inventory.reports.title')">
          @for (k of kinds(); track k) {
            <button tuiChip type="button" size="s" role="tab" class="tab" [attr.aria-selected]="k === kind()" [appearance]="k === kind() ? 'primary' : 'neutral'"
                    (click)="pick(k)" [attr.data-testid]="TID.inv.reportTab(k)">{{ t('inventory.reports.kind.' + k) }}</button>
          }
        </div>

        @if (hasPeriod()) {
          <form class="period card" (submit)="$event.preventDefault(); apply()">
            <tui-textfield>
              <label tuiLabel>{{ t('inventory.reports.from') }}</label>
              <input tuiInputDate name="from" [(ngModel)]="fromDraft" [attr.data-testid]="TID.inv.reportFrom" />
              <tui-calendar *tuiDropdown />
            </tui-textfield>
            <tui-textfield>
              <label tuiLabel>{{ t('inventory.reports.to') }}</label>
              <input tuiInputDate name="to" [(ngModel)]="toDraft" [attr.data-testid]="TID.inv.reportTo" />
              <tui-calendar *tuiDropdown />
            </tui-textfield>
            <button tuiButton type="submit" appearance="secondary" size="m" iconStart="@tui.filter" [attr.data-testid]="TID.inv.reportApply">
              {{ t('inventory.reports.apply') }}
            </button>
          </form>
        }

        <div class="card">
          @if (res.isLoading() && !report()) {
            <span class="sk" [tuiSkeleton]="true">—</span>
          } @else if (res.error() && !report()) {
            <div tuiNotification appearance="negative" size="s" icon="@tui.cloud-off">{{ t('inventory.common.loadFailed') }}</div>
          } @else if (report(); as r) {
            @if (r.truncated) {
              <div tuiNotification appearance="warning" size="s" icon="@tui.triangle-alert" [attr.data-testid]="TID.inv.reportTruncated">
                {{ t('inventory.reports.truncated') }}
              </div>
            }
            @if (!r.rows.length) {
              <p class="muted">{{ t('inventory.reports.empty') }}</p>
            } @else {
              <div class="table-wrap">
                @switch (r.kind) {
                  @case ('sales') {
                    <table class="rep">
                      <thead><tr>
                        <th>{{ t('inventory.common.item') }}</th><th class="n">{{ t('inventory.reports.sold') }}</th><th class="n">{{ t('inventory.reports.free') }}</th>
                        <th class="n">{{ t('inventory.reports.returned') }}</th><th class="n">{{ t('inventory.reports.revenue') }}</th>
                        <th class="n">{{ t('inventory.reports.walkInRevenue') }}</th>
                        @if (r.costs) { <th class="n">{{ t('inventory.reports.cost') }}</th><th class="n">{{ t('inventory.reports.margin') }}</th> }
                      </tr></thead>
                      <tbody>
                        @for (x of salesRows(); track x.itemId; let i = $index) {
                          <tr [attr.data-testid]="TID.inv.reportRow(i)">
                            <td><a [routerLink]="['/m/inv-item', x.itemId]"><bdi>{{ x.name }}</bdi></a></td>
                            <td class="n num">{{ x.soldQty | num }}</td><td class="n num">{{ x.freeQty | num }}</td><td class="n num">{{ x.returnedQty | num }}</td>
                            <td class="n">{{ x.revenue | money }}</td><td class="n">{{ x.walkInRevenue | money }}</td>
                            @if (r.costs) { <td class="n">{{ (x.cost ?? 0) | money }}</td><td class="n">{{ (x.margin ?? 0) | money }}</td> }
                          </tr>
                        }
                      </tbody>
                      <tfoot><tr>
                        <th>{{ t('inventory.reports.total') }}</th>
                        <th class="n num">{{ salesTotal().soldQty | num }}</th><th class="n num">{{ salesTotal().freeQty | num }}</th>
                        <th class="n num">{{ salesTotal().returnedQty | num }}</th><th class="n">{{ salesTotal().revenue | money }}</th>
                        <th class="n">{{ salesTotal().walkInRevenue | money }}</th>
                        @if (r.costs) { <th class="n">{{ salesTotal().cost | money }}</th><th class="n">{{ salesTotal().margin | money }}</th> }
                      </tr></tfoot>
                    </table>
                  }
                  @case ('free') {
                    <table class="rep">
                      <thead><tr>
                        <th>{{ t('inventory.reports.group') }}</th><th>{{ t('inventory.common.item') }}</th>
                        <th class="n">{{ t('inventory.reports.given') }}</th><th class="n">{{ t('inventory.reports.members') }}</th>
                      </tr></thead>
                      <tbody>
                        @for (x of freeRows(); track $index; let i = $index) {
                          <tr [attr.data-testid]="TID.inv.reportRow(i)">
                            <td>@if (x.groupId) { <a [routerLink]="['/m/group', x.groupId]"><bdi>{{ x.groupName }}</bdi></a> } @else { — }</td>
                            <td><bdi>{{ x.name }}</bdi></td>
                            <td class="n num">{{ x.given | num }}</td><td class="n num">{{ x.groupId ? (x.members | num) : '—' }}</td>
                          </tr>
                        }
                      </tbody>
                    </table>
                  }
                  @case ('moves') {
                    <table class="rep">
                      <thead><tr>
                        <th>{{ t('inventory.moves.at') }}</th><th>{{ t('inventory.common.item') }}</th><th>{{ t('inventory.moves.kind') }}</th>
                        <th class="n">{{ t('inventory.moves.qty') }}</th>
                        @if (r.costs) { <th class="n">{{ t('inventory.moves.unitCost') }}</th> }
                        <th>{{ t('inventory.moves.ref') }}</th><th>{{ t('inventory.moves.by') }}</th>
                      </tr></thead>
                      <tbody>
                        @for (m of moveRows(); track m.id; let i = $index) {
                          <tr [attr.data-testid]="TID.inv.reportRow(i)">
                            <td class="nowrap">{{ m.at | appDate: 'datetime' }}</td>
                            <td><a [routerLink]="['/m/inv-item', m.itemId]"><bdi>{{ m.itemName }}</bdi></a></td>
                            <td>{{ optLabel(moveKinds, m.kind) }}</td>
                            <td class="n num" [class.in]="m.qty > 0" [class.out]="m.qty < 0"><bdi dir="ltr">{{ m.qty > 0 ? '+' : '' }}{{ m.qty | num }}</bdi></td>
                            @if (r.costs) { <td class="n">{{ m.unitCost === null ? '—' : (m.unitCost | money) }}</td> }
                            <td>@if (m.orderId) { <a [routerLink]="['/m/inv-order', m.orderId]"><bdi dir="ltr">{{ m.ref }}</bdi></a> } @else { <bdi dir="ltr">{{ m.ref ?? '—' }}</bdi> }</td>
                            <td><bdi>{{ m.by ?? '—' }}</bdi></td>
                          </tr>
                        }
                      </tbody>
                    </table>
                  }
                  @default {
                    <table class="rep">
                      <thead><tr>
                        <th>{{ t('inventory.common.item') }}</th><th>{{ t('inventory.reports.kindCol') }}</th>
                        <th class="n">{{ t('inventory.stock.onHand') }}</th><th class="n">{{ t('inventory.stock.reserved') }}</th>
                        <th class="n">{{ t('inventory.stock.available') }}</th><th class="n">{{ t('inventory.stock.reorderLevel') }}</th>
                        <th class="n">{{ t('inventory.reports.price') }}</th>
                        @if (r.costs) { <th class="n">{{ t('inventory.stock.avgCost') }}</th><th class="n">{{ t('inventory.stock.value') }}</th> }
                      </tr></thead>
                      <tbody>
                        @for (x of stockRows(); track x.itemId; let i = $index) {
                          <tr [class.low]="x.reorderLevel > 0 && x.available <= x.reorderLevel" [attr.data-testid]="TID.inv.reportRow(i)">
                            <td><a [routerLink]="['/m/inv-item', x.itemId]"><bdi>{{ x.name }}</bdi></a><br /><small><bdi dir="ltr" class="num">{{ x.barcode }}</bdi></small></td>
                            <td>{{ optLabel(itemKinds, x.kind) }}</td>
                            <td class="n num">{{ x.onHand | num }}</td><td class="n num">{{ x.reserved | num }}</td>
                            <td class="n num">{{ x.available | num }}</td><td class="n num">{{ x.reorderLevel | num }}</td>
                            <td class="n">{{ x.price | money }}</td>
                            @if (r.costs) { <td class="n">{{ (x.avgCost ?? 0) | money }}</td><td class="n">{{ (x.value ?? 0) | money }}</td> }
                          </tr>
                        }
                      </tbody>
                      @if (r.costs) {
                        <tfoot><tr>
                          <th colspan="8">{{ t('inventory.reports.totalValue') }}</th><th class="n">{{ stockValue() | money }}</th>
                        </tr></tfoot>
                      }
                    </table>
                  }
                }
              </div>
            }
          }
        </div>
      }
    </section>
  `,
  styles: `
    .tabs { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); }
    .tab { cursor: pointer; }
    .card { display: flex; flex-direction: column; gap: var(--ecms-space-3); }
    .period { flex-direction: row; flex-wrap: wrap; align-items: flex-end; gap: var(--ecms-space-3); }
    .period tui-textfield { inline-size: 12rem; }
    .sk { display: block; block-size: 220px; border-radius: var(--ecms-radius-l); }
    .muted { margin: 0; color: var(--ecms-text-2); }
    .table-wrap { overflow-x: auto; }
    .rep { inline-size: 100%; border-collapse: collapse; font-size: 13.5px; }
    .rep th, .rep td { padding: 6px 8px; border-block-end: 1px solid var(--ecms-border); text-align: start; vertical-align: top; }
    .rep thead th { font: var(--ecms-font-caption); color: var(--ecms-text-2); white-space: nowrap; }
    .rep tfoot th { font-weight: 700; border-block-start: 2px solid var(--ecms-border-strong); }
    .rep .n { text-align: end; white-space: nowrap; }
    .rep small { color: var(--ecms-text-3); }
    .rep tr.low td { background: var(--ecms-warn-bg); }
    .rep .in { color: var(--ecms-ok); }
    .rep .out { color: var(--ecms-bad); }
    .nowrap { white-space: nowrap; }
    @media (max-width: 599.98px) {
      .tabs { flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; margin-inline: -16px; padding-inline: 16px; }
      .tab { flex: none; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ReportsPage {
  private api = inject(InventoryApi);
  private auth = inject(AuthService);
  private router = inject(Router);
  private i18n = inject(I18nService);
  protected readonly TID = TID;
  /** the reports this user may open: «المبيعات» (revenue) only with money rights (canSeeBookSales, as the API) */
  protected readonly kinds = computed(() => INV_REPORTS.filter((k) => k !== 'sales' || canSeeBookSales(this.auth.user())));
  protected readonly itemKinds = INV_ITEM_KIND_OPTIONS;
  protected readonly moveKinds = INV_MOVE_KIND_OPTIONS;

  /** ?kind= (component input binding) */
  readonly kindParam = input<string | undefined>(undefined, { alias: 'kind' });
  private readonly picked = signal<InvReportKind | null>(null);
  readonly kind = computed<InvReportKind>(() => {
    const k = this.picked() ?? (isKind(this.kindParam()) ? (this.kindParam() as InvReportKind) : 'stock');
    return this.kinds().includes(k) ? k : 'stock';
  });
  readonly hasPeriod = computed(() => PERIOD_KINDS.has(this.kind()));
  readonly canRead = computed(() => {
    const u = this.auth.user();
    return canSeeInventory(u) && (this.auth.can('inv-item:read') || this.auth.can('book:sell') || this.auth.can('stock:manage'));
  });

  /** the period applied (this month by default); the boxes hold the draft until «عرض» */
  private readonly period = signal({ from: `${cairoToday().slice(0, 8)}01`, to: cairoToday() });
  protected fromDraft: string | null = this.period().from;
  protected toDraft: string | null = this.period().to;

  protected readonly res = rxResource({
    params: () => (this.canRead() ? { kind: this.kind(), ...(this.hasPeriod() ? this.period() : {}), lang: this.i18n.lang() } : undefined),
    stream: ({ params }) => this.api.report(params.kind, { from: 'from' in params ? params.from || null : null, to: 'to' in params ? params.to || null : null }),
  });
  readonly report = computed(() => (this.res.hasValue() ? this.res.value() : null));
  readonly stockRows = computed(() => (this.report()?.kind === 'stock' || this.report()?.kind === 'low' ? (this.report()!.rows as InvStockRow[]) : []));
  readonly salesRows = computed(() => (this.report()?.kind === 'sales' ? (this.report()!.rows as InvSalesRow[]) : []));
  readonly freeRows = computed(() => (this.report()?.kind === 'free' ? (this.report()!.rows as InvFreeRow[]) : []));
  readonly moveRows = computed(() => (this.report()?.kind === 'moves' ? (this.report()!.rows as InvMoveRow[]) : []));
  readonly salesTotal = computed(() => {
    const t = { soldQty: 0, freeQty: 0, returnedQty: 0, revenue: 0, walkInRevenue: 0, cost: 0, margin: 0 };
    for (const r of this.salesRows()) {
      t.soldQty += r.soldQty;
      t.freeQty += r.freeQty;
      t.returnedQty += r.returnedQty;
      t.revenue += r.revenue;
      t.walkInRevenue += r.walkInRevenue;
      t.cost += r.cost ?? 0;
      t.margin += r.margin ?? 0;
    }
    return t;
  });
  readonly stockValue = computed(() => this.stockRows().reduce((s, r) => s + (r.value ?? 0), 0));

  pick(k: InvReportKind) {
    this.picked.set(k);
    void this.router.navigate([], { queryParams: { kind: k }, replaceUrl: true });
  }

  apply() {
    const from = this.fromDraft ?? '';
    const to = this.toDraft ?? '';
    this.period.set({ from: from && to && from > to ? to : from, to: from && to && from > to ? from : to });
  }

  protected optLabel(options: readonly SelectionOption[], value: string): string {
    const o = options.find((x) => x.value === value);
    return o ? this.i18n.l(o.label) : value;
  }
}
