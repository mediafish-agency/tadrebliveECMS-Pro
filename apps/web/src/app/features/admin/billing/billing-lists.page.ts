import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Router } from '@angular/router';
import type { M2O } from '@ecms/shared';
import { ListView } from '../../../engine/list/list-view';
import { PLATFORM_SCOPE } from '../platform-api';

/**
 * /admin/billing/invoices «فواتير الاشتراكات»: the engine list of `saas-invoice` (read-only; its registry filters: open,
 * paid, void, mismatch, production, and — cart payments — from an order / invoice mode: the «طلب الاشتراك» column tags a
 * mirror invoice with its order). A row opens /m/saas-invoice/:id — the detail with its actions (FORM_OVERRIDES).
 */
@Component({
  selector: 'ecms-billing-invoices-page',
  imports: [ListView],
  providers: [PLATFORM_SCOPE],
  template: `<ecms-list-view model="saas-invoice" [createAction]="false" />`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BillingInvoicesPage {}

/**
 * /admin/billing/orders «طلبات الاشتراك» (cart payments, W2): the engine list of `saas-order` (read-only; filters on the
 * state — live, payment pending, paid, void —, the method, the Odoo environment, the reconciliation and money paid after
 * a void, from the registry). A row opens /m/saas-order/:id — the order's detail with its actions (FORM_OVERRIDES).
 */
@Component({
  selector: 'ecms-billing-orders-page',
  imports: [ListView],
  providers: [PLATFORM_SCOPE],
  template: `<ecms-list-view model="saas-order" [createAction]="false" />`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BillingOrdersPage {}

/**
 * /admin/billing/payments «مدفوعات الاشتراكات»: the engine list of `saas-payment` (what Odoo reported for each invoice).
 * A row opens its invoice.
 */
@Component({
  selector: 'ecms-billing-payments-page',
  imports: [ListView],
  providers: [PLATFORM_SCOPE],
  template: `<ecms-list-view model="saas-payment" [createAction]="false" (rowOpen)="open($event)" />`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BillingPaymentsPage {
  private router = inject(Router);

  protected open(row: Record<string, unknown> & { id: number }): void {
    const inv = row['invoiceId'] as M2O | number | null;
    const id = typeof inv === 'number' ? inv : inv?.id;
    if (id) void this.router.navigate(['/m/saas-invoice', id]);
  }
}
