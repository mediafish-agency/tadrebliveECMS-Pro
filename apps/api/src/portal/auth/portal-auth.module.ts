import { Module } from '@nestjs/common';
import { AuthModule } from '../../auth/auth.module.js';
import { CommerceModule } from '../../commerce/commerce.module.js';
import { PortalAuthController } from './portal-auth.controller.js';
import { PortalLinksAdminController } from './portal-links-admin.controller.js';
import { PortalMeController } from './portal-me.controller.js';

/**
 * A6 «portal auth» (apps/api/src/portal/auth/**): OTP sign-in, login links, sessions and devices, the identity's own
 * routes, the DB-counted limits. Imports AuthModule (PortalTokens) and CommerceModule (OtpService). Registered by
 * PortalModule (p4-0); A6 adds its providers HERE.
 */
@Module({
  imports: [AuthModule, CommerceModule],
  controllers: [PortalAuthController, PortalMeController, PortalLinksAdminController],
})
export class PortalAuthModule {}
