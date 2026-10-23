import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiBadge, TuiSkeleton } from '@taiga-ui/kit';
import { TID, type SaasOrderDto } from '@ecms/shared';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { PageHeader } from '../../../core/ui/page-header';
import { EmptyState } from '../../../shared/ui/empty-state';
import { SAAS_VAT_PCT, SaasMoneyPipe } from '../billing-money';
import type { CartTarget } from './cart.view';
import { LinesList } from '../lines.list';
import type { OrderLoad } from './order-session';

/**
 * The frame of every cart page (`/subscription/checkout|pay|result/…`): «رجوع» to where the owner came from, the page
 * title, and the order in one line — the amount VAT included («شامل ضريبة القيمة المضافة 14%»), its number and period,
 * «البيئة التجريبية» in a test environment — then the page's own content. While the order loads: a skeleton; an
 * unknown order: «طلب الاشتراك غير موجود» and the way back; a failed load: «إعادة المحاولة».
 */
@Component({
  selector: 'ecms-cart-frame',
  imports: [RouterLink, TranslocoPipe, TuiBadge, TuiButton, TuiIcon, TuiSkeleton, PageHeader, EmptyState, LinesList, SaasMoneyPipe, ...I18N_PIPES],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="page narrow enter cart" [attr.data-testid]="testId()">
      <a class="back" [routerLink]="back().commands" [queryParams]="back().queryParams">
        <tui-icon [icon]="i18n.isRtl() ? '@tui.arrow-right' : '@tui.arrow-left'" />{{ backLabel() }}
      </a>
      <ecms-page-header [title]="title()" [pinnable]="false" />

      @switch (load()) {
        @case ('ready') {
          @if (order(); as o) {
            <div class="card summary" [attr.data-order-state]="o.state">
              <div class="amount">
                <span class="a-label">{{ 'subscription.cart.amount' | transloco }}</span>
                <span class="a-value" [attr.data-testid]="TID.subscription.cart.amount">{{ o.amountGross | saasMoney }}</span>
                <span class="a-note">{{ 'subscription.vatIncluded' | transloco: { pct: (vatPct | num: 0 : 'percent') } }}</span>
              </div>
              <dl class="meta">
                <div><dt>{{ 'subscription.cart.orderNumber' | transloco }}</dt><dd><bdi dir="ltr" class="num">{{ o.number }}</bdi></dd></div>
                <div>
                  <dt>{{ 'subscription.invoice.period' | transloco }}</dt>
                  <dd><bdi>{{ 'subscription.invoice.range' | transloco: { from: (o.periodStart | appDate), to: (o.periodEnd | appDate) } }}</bdi> · {{ 'subscription.periods.' + o.period | transloco }}</dd>
                </div>
              </dl>
              @if (multiLine(o.lines)) { <ecms-lines-list class="lines" [lines]="o.lines!" /> }
              @if (testEnvironment()) {
                <span tuiBadge appearance="info" size="m" class="env" [attr.data-testid]="TID.subscription.testEnvironment">
                  <tui-icon icon="@tui.flask-conical" />{{ 'subscription.testEnvironment' | transloco }}
                </span>
              }
            </div>
          }
          <ng-content />
        }
        @case ('missing') {
          <div class="card">
            <ecms-empty-state icon="file-question" [title]="'subscription.cart.errors.order_not_found' | transloco" [message]="'subscription.cart.missingHint' | transloco">
              <a tuiButton appearance="secondary" size="m" routerLink="/subscription">{{ 'subscription.cart.backToSubscription' | transloco }}</a>
            </ecms-empty-state>
          </div>
        }
        @case ('failed') {
          <div class="card">
            <ecms-empty-state icon="cloud-off" [title]="'subscription.cart.loadFailed' | transloco" message="">
              <button tuiButton type="button" appearance="secondary" size="m" iconStart="@tui.refresh-cw" (click)="retry.emit()">{{ 'subscription.retry' | transloco }}</button>
            </ecms-empty-state>
          </div>
        }
        @default {
          <div class="card skeleton" aria-busy="true">
            <span class="sk sk-title" [tuiSkeleton]="true">—</span>
            <span class="sk sk-block" [tuiSkeleton]="true">—</span>
          </div>
        }
      }
    </section>
  `,
  styles: `
    :host { display: block; }
    .cart { gap: var(--ecms-space-4); }
    .back {
      display: inline-flex; align-items: center; gap: 6px; align-self: flex-start; min-block-size: 44px; margin-block: -8px -12px;
      color: var(--ecms-text-2); text-decoration: none; font: var(--ecms-font-label);
      tui-icon { font-size: 16px; }
      &:hover { color: var(--ecms-text); text-decoration: underline; }
      &:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: 2px; border-radius: 4px; }
    }
    .summary { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-3) var(--ecms-space-6); }
    .amount { display: flex; flex-direction: column; gap: 2px; min-inline-size: 11rem; }
    .a-label { font: var(--ecms-font-label); color: var(--ecms-text-2); }
    .a-value { font: var(--ecms-font-display); font-weight: 600; font-variant-numeric: tabular-nums; color: var(--ecms-text); }
    .a-note { color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    .meta { flex: 1 1 18rem; display: flex; flex-wrap: wrap; gap: var(--ecms-space-3) var(--ecms-space-5); margin: 0; min-inline-size: 0; }
    .meta div { display: flex; flex-direction: column; gap: 2px; min-inline-size: 0; }
    .meta dt { font: var(--ecms-font-label); color: var(--ecms-text-2); }
    .meta dd { margin: 0; font-weight: 500; overflow-wrap: anywhere; }
    .num { font-variant-numeric: tabular-nums; }
    .env { gap: 4px; tui-icon { font-size: 14px; } }
    .lines { flex: 1 1 100%; }
    .skeleton { display: flex; flex-direction: column; gap: var(--ecms-space-3); }
    .sk { display: block; border-radius: var(--ecms-radius-s); }
    .sk-title { block-size: 28px; inline-size: 40%; }
    .sk-block { block-size: 120px; }
    @media (max-width: 599.98px) {
      .summary { gap: var(--ecms-space-3); }
      .a-value { font: var(--ecms-font-title); }
    }
  `,
})
export class CartFrame {
  protected readonly TID = TID;
  protected readonly vatPct = SAAS_VAT_PCT;
  protected readonly i18n = inject(I18nService);

  readonly title = input.required<string>();
  readonly testId = input.required<string>();
  readonly load = input.required<OrderLoad>();
  readonly order = input<SaasOrderDto | null>(null);
  readonly testEnvironment = input(false);
  readonly back = input<CartTarget>({ commands: ['/subscription'] });
  readonly backLabelKey = input('subscription.cart.backToSubscription');
  readonly retry = output<void>();

  protected readonly backLabel = computed(() => this.i18n.t(this.backLabelKey()));
  /** Phase 10: the order's lines are listed when it is more than its plan's one line (packs, a prorated change) */
  protected multiLine(lines: SaasOrderDto['lines']): boolean {
    return !!lines && (lines.length > 1 || lines.some((l) => l.prorated));
  }
}
