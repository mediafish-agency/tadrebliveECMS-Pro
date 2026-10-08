import { ChangeDetectionStrategy, Component } from '@angular/core';
import { PLATFORM_SCOPE } from '../../platform-admin/platform-api';
import { AdminPlaceholder } from '../admin-placeholder';

/** /admin dashboard (KPIs, ops alerts; docs/SAAS-DESIGN.md §5.6). OWNER: W1. p1-0 placeholder. */
@Component({
  selector: 'ecms-admin-dashboard-page',
  imports: [AdminPlaceholder],
  providers: [PLATFORM_SCOPE],
  template: `<ecms-admin-placeholder titleKey="platform.admin.dashboard" icon="layout-dashboard" />`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AdminDashboardPage {}
