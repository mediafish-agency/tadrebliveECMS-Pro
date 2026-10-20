import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiBadge, TuiSegmented, TuiSkeleton, TuiStatus } from '@taiga-ui/kit';
import { firstValueFrom } from 'rxjs';
import { SAAS_INVOICE_STATE_OPTIONS, SAAS_ORDER_STATE_OPTIONS, type SaasReconciliationReport } from '@ecms/shared';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { PageHeader } from '../../../core/ui/page-header';
import { EmptyState } from '../../../shared/ui/empty-state';
import { StatusBadge } from '../../../shared/ui/status-badge';
import { ADMIN_TID } from '../admin-tid';
import { BillingApi } from './billing-api';

/** The look-back windows offered (B1 answers 1..35 days). */
const WINDOWS = [1, 7, 35] as const;
/** The enforcement `shadow` → `on` gate wants this many consecutive clean nights (docs/BILLING.md §4). */
export const CLEAN_NIGHTS_GATE = 7;

/**
 * /admin/billing/reconciliation «المطابقة مع mediafish» (GET API.platform.billing.reconciliation?days; `saas-invoice:read`): the
 * nightly run (03:00 Cairo) — when it last ran and whether it was clean, the consecutive clean nights against the
 * gate of 7 (the enforcement's shadow → on), how many invoices it compared, and every finding of the window with what
 * ECMS did (only «Odoo paid, ECMS open» is fixed automatically; the rest is an alert to handle, docs/BILLING.md §6).
 * Cart payments (W2): the nightly ORDER findings are listed too (tagged «طلب», linked to the order; their own words).
 */
@Component({
  selector: 'ecms-billing-reconciliation-page',
  imports: [RouterLink, TranslocoPipe, TuiBadge, TuiButton, TuiIcon, TuiSegmented, TuiSkeleton, TuiStatus, PageHeader, EmptyState, StatusBadge,
    ...I18N_PIPES],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page enter" [attr.data-testid]="TID.reconciliation">
      <ecms-page-header [title]="'platform.billing.nav.reconciliation' | transloco" [subtitle]="'platform.billing.reconcile.subtitle' | transloco">
        <tui-segmented size="s" [activeItemIndex]="windowIndex()" (activeItemIndexChange)="pick($event)" [attr.aria-label]="'platform.billing.reconcile.window' | transloco">
          @for (d of windows; track d) { <button type="button">{{ 'platform.billing.reconcile.windows.' + d | transloco }}</button> }
        </tui-segmented>
      </ecms-page-header>

      @if (failed()) {
        <div class="card"><ecms-empty-state icon="cloud-off" [title]="'errors.generic' | transloco" message="">
          <button tuiButton type="button" appearance="secondary" size="m" (click)="load()">{{ 'common.retry' | transloco }}</button>
        </ecms-empty-state></div>
      } @else {
        @let r = report();
        <section class="card summary">
          @if (!r) { <span class="sk" [tuiSkeleton]="true">—</span> }
          @else {
            <div class="status" [attr.data-ok]="r.lastRunOk">
              <span class="s-ico"><tui-icon [icon]="r.lastRunAt === null ? '@tui.clock' : r.lastRunOk ? '@tui.circle-check' : '@tui.triangle-alert'" /></span>
              <div class="s-text">
                <h2>{{ 'platform.billing.reconcile.' + headline(r) | transloco }}</h2>
                @if (r.lastRunAt) { <p>{{ 'platform.billing.reconcile.lastRun' | transloco: { at: (r.lastRunAt | appDate: 'datetime'), n: (r.compared | num) } }}</p> }
                @else { <p>{{ 'platform.billing.reconcile.neverHint' | transloco }}</p> }
                @if (headline(r) === 'failed') { <p>{{ 'platform.billing.reconcile.failedHint' | transloco }}</p> }
              </div>
            </div>
            <div class="gate">
              <span class="g-label">{{ 'platform.billing.reconcile.cleanNights' | transloco }}</span>
              <span class="g-value"><bdi dir="ltr">{{ r.cleanDays | num }} / {{ gate | num }}</bdi></span>
              <span class="g-bar" aria-hidden="true"><span class="g-fill" [style.inline-size.%]="gatePct()"></span></span>
              <span class="g-note">{{ (r.cleanDays >= gate ? 'platform.billing.reconcile.gateMet' : 'platform.billing.reconcile.gateHint') | transloco }}</span>
            </div>
          }
        </section>

        <section class="card flush">
          <header class="section-header pad"><span class="section-icon"><tui-icon icon="@tui.scale" /></span>
            <div><h2>{{ 'platform.billing.reconcile.items' | transloco }}</h2><div class="hint">{{ 'platform.billing.reconcile.itemsHint' | transloco }}</div></div></header>
          @if (r && !r.items.length) {
            <div class="pad-b"><div class="notice ok"><tui-icon icon="@tui.circle-check" /><span>{{ 'platform.billing.reconcile.none' | transloco }}</span></div></div>
          } @else if (r) {
            <div class="table-wrap">
              <table class="simple">
                <thead><tr>
                  <th scope="col">{{ 'platform.billing.cols.document' | transloco }}</th><th scope="col">{{ 'platform.billing.cols.finding' | transloco }}</th>
                  <th scope="col">{{ 'platform.billing.cols.ecms' | transloco }}</th><th scope="col">{{ 'platform.billing.cols.odoo' | transloco }}</th>
                  <th scope="col">{{ 'platform.billing.cols.handled' | transloco }}</th><th scope="col">{{ 'platform.billing.cols.detected' | transloco }}</th>
                </tr></thead>
                <tbody>
                  @for (it of r.items; track it.source + it.number + it.kind + it.detectedAt) {
                    <tr [attr.data-kind]="it.kind" [attr.data-source]="it.source">
                      <td class="doc">
                        @if (it.source === 'order' && it.orderId) { <a class="link" [routerLink]="['/m/saas-order', it.orderId]"><bdi dir="ltr">{{ it.number }}</bdi></a> }
                        @else if (it.invoiceId) { <a class="link" [routerLink]="['/m/saas-invoice', it.invoiceId]"><bdi dir="ltr">{{ it.number }}</bdi></a> }
                        @else { <bdi dir="ltr">{{ it.number }}</bdi> }
                        <span class="tag" [attr.data-source]="it.source">{{ 'platform.billing.aging.sources.' + it.source | transloco }}</span>
                      </td>
                      <td>{{ 'platform.billing.reconcile.' + (it.source === 'order' ? 'orderKinds.' : 'kinds.') + it.kind | transloco }}</td>
                      <td><ecms-status-badge [value]="it.ecmsState" [options]="it.source === 'order' ? orderStateOptions : stateOptions" /></td>
                      <td><bdi dir="ltr" class="mono">{{ it.odooState ?? '—' }} · {{ it.odooPaymentState ?? '—' }}</bdi></td>
                      <td>@if (it.fixed) { <span tuiBadge tuiStatus appearance="positive" size="s">{{ 'platform.billing.reconcile.fixed' | transloco }}</span> }
                          @else { <span tuiBadge tuiStatus appearance="negative" size="s">{{ 'platform.billing.reconcile.alert' | transloco }}</span> }</td>
                      <td>{{ it.detectedAt | appDate: 'datetime' }}</td>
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
    .summary { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-4) var(--ecms-space-6); }
    .status { display: flex; align-items: flex-start; gap: var(--ecms-space-3); flex: 1 1 20rem; min-inline-size: 0; }
    .s-ico { display: grid; place-items: center; inline-size: 44px; block-size: 44px; flex: none; border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2);
      color: var(--ecms-text-2); tui-icon { font-size: 22px; } }
    .status[data-ok='true'] .s-ico { background: var(--ecms-ok-bg); color: var(--ecms-ok); }
    .status[data-ok='false'] .s-ico { background: var(--ecms-bad-bg); color: var(--ecms-bad); }
    .s-text h2 { margin: 0; font: var(--ecms-font-heading); }
    .s-text p { margin: 4px 0 0; color: var(--ecms-text-2); }
    .gate { display: flex; flex-direction: column; gap: 4px; flex: 0 1 16rem; min-inline-size: 12rem; }
    .g-label { font: var(--ecms-font-label); color: var(--ecms-text-2); }
    .g-value { font: var(--ecms-font-title); font-variant-numeric: tabular-nums; }
    .g-bar { display: block; block-size: 6px; border-radius: 3px; background: var(--ecms-surface-2); overflow: hidden; }
    .g-fill { display: block; block-size: 100%; background: var(--ecms-ok); border-radius: 3px; }
    .g-note { color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    .card.flush { gap: 0; }
    .pad { padding: var(--ecms-space-5) var(--ecms-space-5) var(--ecms-space-4); margin: 0; }
    .pad-b { padding: 0 var(--ecms-space-5) var(--ecms-space-5); }
    .sk { display: block; block-size: 64px; inline-size: 100%; border-radius: var(--ecms-radius-s); }
    .mono { font-family: ui-monospace, monospace; font-size: 12.5px; }
    .link { color: var(--ecms-link); text-decoration: none; } .link:hover { text-decoration: underline; }
    .doc { white-space: nowrap; }
    .tag { display: inline-block; margin-inline-start: var(--ecms-space-2); padding: 0 6px; border-radius: var(--ecms-radius-s); font: var(--ecms-font-caption);
      color: var(--ecms-text-2); background: var(--ecms-surface-2); border: 1px solid var(--ecms-border); }
    .tag[data-source='order'] { color: var(--ecms-info); border-color: currentColor; background: transparent; }
  `,
})
export class BillingReconciliationPage {
  protected readonly TID = ADMIN_TID;
  protected readonly windows = WINDOWS;
  protected readonly gate = CLEAN_NIGHTS_GATE;
  protected readonly stateOptions = SAAS_INVOICE_STATE_OPTIONS;
  protected readonly orderStateOptions = SAAS_ORDER_STATE_OPTIONS;
  private api = inject(BillingApi);
  readonly days = signal<number>(7);
  readonly report = signal<SaasReconciliationReport | null>(null);
  readonly failed = signal(false);
  protected readonly windowIndex = computed(() => Math.max(0, WINDOWS.indexOf(this.days() as (typeof WINDOWS)[number])));
  protected readonly gatePct = computed(() => Math.min(100, Math.round(((this.report()?.cleanDays ?? 0) / CLEAN_NIGHTS_GATE) * 100)));

  constructor() {
    void this.load();
  }

  /** never ran · clean · its findings are listed · it did not complete (an Odoo error: no finding to list) */
  protected headline(r: SaasReconciliationReport): 'never' | 'clean' | 'findings' | 'failed' {
    if (r.lastRunAt === null) return 'never';
    if (r.lastRunOk) return 'clean';
    return r.items.length ? 'findings' : 'failed';
  }

  protected pick(i: number): void {
    const d = WINDOWS[i];
    if (!d || d === this.days()) return;
    this.days.set(d);
    void this.load();
  }

  async load(): Promise<void> {
    this.failed.set(false);
    this.report.set(null);
    try {
      this.report.set(await firstValueFrom(this.api.reconciliation(this.days())));
    } catch {
      this.failed.set(true);
    }
  }
}
