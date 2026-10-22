/**
 * P8-A2 — the portal side of the «ECMS Pro» app (docs/PHASE8-APPS-PLAN.md §2.1, §2.3, §2.11; CONTRACTS «Phase 8 — step 0»
 * and «Phase 9 — L-A2»): `portal/auth/mobile/**` — POST MOBILE_PATHS.portal.{request, verify, link, code, refresh,
 * logout} (portal-mobile.controller.ts / .service.ts: @PortalPublic() @MobileApi(), verify / link / code with
 * `versionGate`; portal-app-session.ts: the device and its family), and the self-erase (PORTAL_APP_PATHS.erase,
 * portal-self-erase.controller.ts, @PortalApi({notice: false})). The `m:p:` token's guard hunk is in
 * portal/portal-auth.guard.ts; the per-device limits in portal/auth/limits.ts and commerce/otp.
 */
import { Module } from '@nestjs/common';
import { AuthModule } from '../../../auth/auth.module.js';
import { CommerceModule } from '../../../commerce/commerce.module.js';
import { PortalAuthModule } from '../portal-auth.module.js';
import { PortalMobileController } from './portal-mobile.controller.js';
import { PortalMobileService } from './portal-mobile.service.js';
import { PortalSelfEraseController } from './portal-self-erase.controller.js';

@Module({
  imports: [AuthModule, CommerceModule, PortalAuthModule],
  controllers: [PortalMobileController, PortalSelfEraseController],
  providers: [PortalMobileService],
})
export class PortalMobileModule {}
