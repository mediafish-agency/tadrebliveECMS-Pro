import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import type { SaasLineDto } from '@ecms/shared';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { SaasMoneyPipe } from './billing-money';
import { PLAN_PIPES } from './plan-format';
import { PLAN_TID } from './plans.tids';

/**
 * The lines of an order, an invoice or a change quote (Phase 10 `SaasLineDto`, docs/PHASE10-PLANS-PLAN.md §3.5): each
 * line's name («باقة التعلّم», «مساحة تعلّم إضافية 5 جيجابايت × 2», «ترقية إلى باقة التعلّم» for a prorated plan
 * line), the days it covers («12 يومًا: من … إلى …» when prorated) and its amount VAT included. A list, not a table: it
 * reads the same at 390 px.
 */
@Component({
  selector: 'ecms-lines-list',
  imports: [TranslocoPipe, SaasMoneyPipe, ...PLAN_PIPES, ...I18N_PIPES],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ul class="lines" [attr.aria-label]="label() || ('subscription.plans.lines.title' | transloco)" [attr.data-testid]="PLAN_TID.lines">
      @for (l of lines(); track l.lineNo) {
        <li [attr.data-kind]="l.kind" [attr.data-code]="l.code" [attr.data-testid]="lineTid()(l.lineNo)">
          <span class="l-text">
            <span class="l-name">
              @if (l.kind === 'plan' && l.prorated) { {{ 'subscription.plans.lines.upgrade' | transloco: { plan: (l.name | l) } }} }
              @else if (l.quantity > 1) { {{ 'subscription.plans.lines.qty' | transloco: { name: (l.name | l), n: (l.quantity | num) } }} }
              @else { {{ l.name | l }} }
            </span>
            <span class="l-sub">
              @if (l.prorated && l.days) {
                <bdi>{{ 'subscription.plans.lines.prorated' | transloco: { days: (l.days | counted: 'days'), from: (l.periodStart | appDate), to: (l.periodEnd | appDate) } }}</bdi>
              } @else {
                <bdi>{{ 'subscription.plans.lines.full' | transloco: { from: (l.periodStart | appDate), to: (l.periodEnd | appDate) } }}</bdi> · {{ 'subscription.periods.' + l.period | transloco }}
              }
            </span>
          </span>
          <span class="l-amount">{{ l.amountGross | saasMoney }}</span>
        </li>
      }
    </ul>
  `,
  styles: `
    :host { display: block; }
    .lines { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
    li { display: flex; align-items: baseline; justify-content: space-between; gap: var(--ecms-space-3); padding-block: var(--ecms-space-2);
      border-block-end: 1px dashed var(--ecms-border); }
    li:last-child { border-block-end: 0; }
    .l-text { display: flex; flex-direction: column; gap: 2px; min-inline-size: 0; }
    .l-name { color: var(--ecms-text); font-weight: 500; overflow-wrap: anywhere; }
    .l-sub { color: var(--ecms-text-2); font: var(--ecms-font-caption); }
    .l-amount { flex: none; font-variant-numeric: tabular-nums; font-weight: 600; color: var(--ecms-text); white-space: nowrap; }
  `,
})
export class LinesList {
  protected readonly PLAN_TID = PLAN_TID;
  readonly lines = input.required<readonly SaasLineDto[]>();
  /** the list's accessible name (default «تفاصيل الطلب») */
  readonly label = input<string>('');
  /** each line's test id (a quote's: `subscription-change-line-<n>`; an order's / invoice's: `subscription-line-<n>`) */
  readonly lineTid = input<(n: number) => string>(PLAN_TID.line);
}
