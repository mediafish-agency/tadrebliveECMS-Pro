import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { TuiIcon } from '@taiga-ui/core';
import { TuiBadge } from '@taiga-ui/kit';
import { TranslocoPipe } from '@jsverse/transloco';
import type { SaasLineDto } from '@ecms/shared';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { SaasMoneyPipe } from '../../subscription/billing-money';
import { linesView } from './billing-view';

/** Test ids of «بنود الطلب / الفاتورة» (e2e/admin-plans.spec.ts). */
export const LINES_TID = { table: 'billing-lines', line: (n: number) => `billing-line-${n}`, total: 'billing-lines-total' } as const;

/**
 * Phase 10 — the lines of an order or invoice in the console (SaasLineDto; billing_lines, D8): the plan's line and the
 * packs' lines, each with its period, quantity, unit price and amount (VAT included), whether it is prorated («12 يومًا
 * من 30») and its mediafish product code, then the total — which equals the document's amount (B1's invariant; a
 * mismatch is flagged). A document of an earlier release reads as its one plan line (the API's saasLegacyPlanLine).
 * Nothing renders without lines (an API before Phase 10).
 */
@Component({
  selector: 'ecms-billing-lines',
  imports: [TranslocoPipe, TuiBadge, TuiIcon, SaasMoneyPipe, ...I18N_PIPES],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (view(); as v) {
      <div class="lines-wrap" [attr.data-testid]="TID.table">
        <h3 class="title">{{ 'platform.billing.lines.title' | transloco }}</h3>
        <ol class="lines">
          @for (l of v.lines; track l.lineNo) {
            <li class="line" [attr.data-testid]="TID.line(l.lineNo)" [attr.data-kind]="l.kind" [attr.data-prorated]="l.prorated || null">
              <div class="l-head">
                <span class="l-name">{{ l.name | l }}@if (l.kind === 'addon' && l.quantity > 1) { <bdi dir="ltr" class="qty">× {{ l.quantity | num }}</bdi> }</span>
                <span class="l-amount num">{{ l.amountGross | saasMoney }}</span>
              </div>
              <div class="l-meta">
                <span>{{ 'platform.billing.range' | transloco: { from: (l.periodStart | appDate), to: (l.periodEnd | appDate) } }}</span>
                @if (l.prorated) {
                  <span tuiBadge appearance="info" size="s">{{ 'platform.billing.lines.prorated' | transloco: { days: (l.days ?? 0 | num), of: (l.periodDays ?? 0 | num) } }}</span>
                } @else {
                  <span>{{ 'platform.subscription.period.' + l.period | transloco }}</span>
                }
                @if (l.quantity > 1 || l.prorated) {
                  <span>{{ 'platform.billing.lines.unit' | transloco: { price: (l.unitGross | saasMoney) } }}</span>
                }
                @if (l.prorated && l.listGross !== l.unitGross) {
                  <span class="muted">{{ 'platform.billing.lines.list' | transloco: { price: (l.listGross | saasMoney) } }}</span>
                }
                <bdi dir="ltr" class="mono code">{{ l.productCode }}</bdi>
              </div>
            </li>
          }
        </ol>
        <div class="total" [attr.data-testid]="TID.total" [attr.data-matches]="v.matches">
          <span>{{ 'platform.billing.lines.total' | transloco }}</span>
          <span class="num">{{ v.total | saasMoney }}</span>
        </div>
        @if (!v.matches) {
          <p class="bad"><tui-icon icon="@tui.triangle-alert" />{{ 'platform.billing.lines.mismatch' | transloco: { amount: (amountGross() | saasMoney) } }}</p>
        }
      </div>
    }
  `,
  styles: `
    :host { display: block; }
    .lines-wrap { display: flex; flex-direction: column; gap: var(--ecms-space-2); }
    .title { margin: 0; font: var(--ecms-font-subheading); font-weight: 600; }
    .lines { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m); }
    .line { display: flex; flex-direction: column; gap: 4px; padding: 10px var(--ecms-space-3); }
    .line + .line { border-block-start: 1px solid var(--ecms-border); }
    .l-head { display: flex; align-items: baseline; justify-content: space-between; gap: var(--ecms-space-3); }
    .l-name { font-weight: 500; color: var(--ecms-text); min-inline-size: 0; overflow-wrap: anywhere; }
    .qty { margin-inline-start: 6px; color: var(--ecms-text-2); white-space: nowrap; }
    .l-amount { font-weight: 600; }
    .l-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 4px var(--ecms-space-3); color: var(--ecms-text-2); font: var(--ecms-font-caption); }
    .muted { color: var(--ecms-text-3); }
    .mono { font-family: ui-monospace, monospace; }
    .code { color: var(--ecms-text-3); }
    .num { font-variant-numeric: tabular-nums; white-space: nowrap; }
    .total { display: flex; justify-content: space-between; gap: var(--ecms-space-3); padding-inline: var(--ecms-space-3); font-weight: 600; }
    .bad { display: flex; align-items: center; gap: 6px; margin: 0; color: var(--ecms-bad); font: var(--ecms-font-caption); tui-icon { font-size: 14px; } }
  `,
})
export class BillingLines {
  readonly lines = input<readonly SaasLineDto[] | null | undefined>(null);
  /** the document's amount (expected_gross): the lines must add up to it */
  readonly amountGross = input.required<number>();
  protected readonly TID = LINES_TID;
  protected readonly view = computed(() => linesView(this.lines(), this.amountGross()));
}
