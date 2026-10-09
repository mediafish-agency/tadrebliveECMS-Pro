import { Module } from '@nestjs/common';
import { PlatformHealthController, PlatformHealthService } from './admin-actions/health.js';
import { OpsAlertsController } from './admin-actions/ops-alerts.controller.js';
import { PlatformDashboardController } from './dashboard/dashboard.controller.js';
import { DashboardService } from './dashboard/dashboard.service.js';
import { PlatformSettingsController } from './settings/platform-settings.controller.js';
import { PlatformSettingsService } from './settings/platform-settings.service.js';
import { StaffController } from './staff/staff.controller.js';
import { StaffHooks } from './staff/staff.hooks.js';
import { StaffService } from './staff/staff.service.js';

/**
 * The platform console's own API (docs/SAAS-DESIGN.md §5.6; work package A3), registered HERE (A3 owns this file):
 *  - staff «فريق المنصة»: `POST /api/platform/staff` (one-time password) and `/:id/reset-password`; the engine model
 *    `platform-admin` lists / edits / archives them through StaffHooks (staff:manage, last owner kept, audited);
 *  - `GET /api/platform/{dashboard,badges}`;
 *  - `GET|PUT /api/platform/settings/:key`, `GET /api/platform/secrets`, `PUT /api/platform/secrets/:key`;
 *  - `POST /api/platform/ops-alerts/:id/ack` and `GET /api/platform/health` (admin-actions/**: any other console action
 *    goes there too).
 * Roles → permissions: auth/accounts.ts (platformPermsFor). Every route is @PlatformApi() + @Can(...); the route
 * inventory (test/auth/route-inventory.spec.ts) lists and checks them. The subscription overrides, signup decisions and
 * Odoo integration endpoints are A1's (CommerceModule).
 */
@Module({
  controllers: [PlatformDashboardController, StaffController, PlatformSettingsController, OpsAlertsController, PlatformHealthController],
  providers: [DashboardService, StaffService, StaffHooks, PlatformSettingsService, PlatformHealthService],
})
export class PlatformConsoleModule {}
