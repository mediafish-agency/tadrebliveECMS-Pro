import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiIcon } from '@taiga-ui/core';
import { ADMIN_TID } from '../admin-tid';
import { PLATFORM_SCOPE } from '../platform-api';

/** The screens of «فواتير الاشتراكات», in the side menu's order (every one needs saas-invoice:read, the route's guard). */
export const BILLING_NAV = [
  { key: 'invoices', icon: 'receipt-text' },
  /** cart payments (W2): the orders of `saas-order` (an order opens at /m/saas-order/:id) */
  { key: 'orders', icon: 'shopping-cart' },
  { key: 'payments', icon: 'banknote' },
  { key: 'revenue', icon: 'chart-column' },
  { key: 'aging', icon: 'hourglass' },
  { key: 'reconciliation', icon: 'scale' },
] as const;
export type BillingNavKey = (typeof BILLING_NAV)[number]['key'];

/**
 * /admin/billing «فواتير الاشتراكات» (docs/SAAS-DESIGN.md §5.6; docs/BILLING.md §5): the screens' own menu (start side;
 * a scrolling strip on phones — the content layout's recipe) around the routed screen: the invoices and payments
 * (engine lists of `saas-invoice` / `saas-payment`), revenue by month, AR aging and the nightly reconciliation. An
 * invoice opens at /m/saas-invoice/:id (FORM_OVERRIDES: the detail with its actions). OWNER: W4. Cart payments (W2):
 * the orders (`saas-order`; an order opens at /m/saas-order/:id, OrderDetailPage).
 */
@Component({
  selector: 'ecms-billing-layout',
  imports: [RouterLink, RouterLinkActive, RouterOutlet, TranslocoPipe, TuiIcon],
  providers: [PLATFORM_SCOPE],
  template: `
    <div class="layout">
      <nav class="side" [attr.aria-label]="'platform.billing.title' | transloco">
        <span class="head">{{ 'platform.billing.title' | transloco }}</span>
        @for (n of nav; track n.key) {
          <a class="item" [routerLink]="n.key" routerLinkActive="on" ariaCurrentWhenActive="page" [attr.data-testid]="TID.billingNav(n.key)">
            <tui-icon [icon]="'@tui.' + n.icon" /><span>{{ 'platform.billing.nav.' + n.key | transloco }}</span>
          </a>
        }
      </nav>
      <div class="main"><router-outlet /></div>
    </div>
  `,
  styles: `
    :host { display: block; }
    .layout { display: grid; grid-template-columns: 220px minmax(0, 1fr); gap: 0; min-block-size: 100%; }
    .side { position: sticky; inset-block-start: 0; align-self: start; display: flex; flex-direction: column; gap: 2px;
      padding: var(--ecms-space-5) var(--ecms-space-3); }
    .head { font: var(--ecms-font-overline); color: var(--ecms-text-2); padding: 0 var(--ecms-space-3) var(--ecms-space-2); }
    .item { position: relative; display: flex; align-items: center; gap: var(--ecms-space-2); padding: 8px var(--ecms-space-3); border-radius: var(--ecms-radius-m);
      color: var(--ecms-text); text-decoration: none; font: var(--ecms-font-body); min-block-size: 40px; }
    .item:hover { background: var(--ecms-surface-2); }
    .item.on { background: var(--ecms-surface); box-shadow: var(--ecms-elevation-1); font-weight: 500; }
    .item.on::before { content: ''; position: absolute; inset-block: 8px; inset-inline-start: 0; inline-size: 3px; border-radius: 2px; background: var(--ecms-signal); }
    .item tui-icon { font-size: 18px; color: var(--ecms-text-2); flex: none; }
    .item:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: 2px; }
    .main { min-inline-size: 0; }
    @media (max-width: 959.98px) {
      .layout { grid-template-columns: minmax(0, 1fr); }
      .side { position: static; flex-direction: row; overflow-x: auto; padding: var(--ecms-space-3) var(--ecms-space-4) 0; gap: var(--ecms-space-1); scrollbar-width: none; }
      .head { display: none; }
      .item { flex: none; white-space: nowrap; min-block-size: 44px; }
      .item.on::before { inset-block: auto 0; inset-inline: 10px; inline-size: auto; block-size: 3px; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BillingLayout {
  protected readonly TID = ADMIN_TID;
  protected readonly nav = BILLING_NAV;
}
