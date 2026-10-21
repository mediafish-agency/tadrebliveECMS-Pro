/**
 * P8-A2 — the portal side of the «ECMS Pro» app (docs/PHASE8-APPS-PLAN.md §2.1, §2.3, §2.11; CONTRACTS «Phase 8 —
 * step 0» and «Phase 9 — L-A2»). EMPTY at step 0; A2 fills it: `portal/auth/mobile/**` (POST
 * MOBILE_PATHS.portal.{request, verify, link, code, refresh, logout} — @PortalPublic() @MobileApi(), verify / link / code
 * with `versionGate`), the self-erase (PORTAL_APP_PATHS.erase, @PortalApi({notice: false})). It imports what it needs
 * from the portal's modules (PortalAuthModule's services: export them in A2's hunk there).
 */
import { Module } from '@nestjs/common';

@Module({})
export class PortalMobileModule {}
