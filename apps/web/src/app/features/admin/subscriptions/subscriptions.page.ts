import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Router } from '@angular/router';
import type { M2O } from '@ecms/shared';
import { ListView } from '../../../engine/list/list-view';
import { PLATFORM_SCOPE } from '../platform-api';

/**
 * /admin/subscriptions «اشتراكات المراكز» (docs/SAAS-DESIGN.md §5.6): the engine list of `saas-subscription`
 * (read-only; its registry filters are the state filters: trial, active, past due, restricted, paying, founding), and
 * a row opens the CENTER, whose «اشتراك المركز» panel holds the dates, the timeline and the override buttons.
 */
@Component({
  selector: 'ecms-subscriptions-page',
  imports: [ListView],
  providers: [PLATFORM_SCOPE],
  template: `<ecms-list-view model="saas-subscription" (rowOpen)="open($event)" />`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SubscriptionsPage {
  private router = inject(Router);

  protected open(row: Record<string, unknown> & { id: number }): void {
    const tenant = row['tenantId'] as M2O | number | null;
    const id = typeof tenant === 'number' ? tenant : tenant?.id;
    if (id) void this.router.navigate(['/m/tenant', id]);
  }
}
