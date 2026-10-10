import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Router } from '@angular/router';
import type { M2O } from '@ecms/shared';
import { ListView } from '../../../engine/list/list-view';
import { PLATFORM_SCOPE } from '../platform-api';

/**
 * /admin/billing/invoices «فواتير الاشتراكات»: the engine list of `saas-invoice` (read-only; its registry filters: open,
 * paid, void, mismatch, production). A row opens /m/saas-invoice/:id — the detail with its actions (FORM_OVERRIDES).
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
