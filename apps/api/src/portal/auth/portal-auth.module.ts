import { Module } from '@nestjs/common';
import { AuthModule } from '../../auth/auth.module.js';
import { CommerceModule } from '../../commerce/commerce.module.js';
import { PortalAuthController } from './portal-auth.controller.js';
import { PortalAuthService } from './portal-auth.service.js';
import { PortalLinksAdminController } from './portal-links-admin.controller.js';
import { PortalMeController } from './portal-me.controller.js';
import { PortalStaffService } from './portal-staff.service.js';

/**
 * A6 «portal auth» (apps/api/src/portal/auth/**): OTP sign-in, login links, sessions and devices, the identity's own
 * routes, the DB-counted limits. Imports AuthModule (PortalTokens) and CommerceModule (OtpService); A7's
 * PORTAL_ACCESS_RESOLVER is found lazily (ModuleRef, not strict) like PortalAuthGuard does. Registered by PortalModule (p4-0).
 */
@Module({
  imports: [AuthModule, CommerceModule],
  controllers: [PortalAuthController, PortalMeController, PortalLinksAdminController],
  providers: [PortalAuthService, PortalStaffService],
  // Phase 8 (P8-A2): the app's sign-in (portal/auth/mobile, PortalMobileModule) reuses the web's service
  exports: [PortalAuthService],
})
export class PortalAuthModule {}
