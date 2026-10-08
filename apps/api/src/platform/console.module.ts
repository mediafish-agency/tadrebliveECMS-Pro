import { Module } from '@nestjs/common';

/**
 * The platform console's own API (docs/SAAS-DESIGN.md §5.6; work package A3): staff «فريق المنصة» (create with a
 * one-time password, roles), `GET /api/platform/{dashboard,badges}`, and the subscription override endpoints
 * (`POST /api/platform/subscriptions/:tenantId/<action>`, API.platform.subscriptions). Controllers live in
 * platform/{staff,dashboard,admin-actions}/** and are registered HERE (A3 owns this file); every route is
 * @PlatformApi() + @Can(...) (platform-perms.ts), and the route-inventory test lists them.
 */
@Module({})
export class PlatformConsoleModule {}
