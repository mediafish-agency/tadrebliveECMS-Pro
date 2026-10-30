/**
 * P8-A4 (+ P8-A5) — the app's public endpoints (docs/PHASE8-APPS-PLAN.md §2.8, §2.10; CONTRACTS «Phase 8 — step 0»):
 *   - the version controller (`app-version.controller.ts`: GET MOBILE_PATHS.publicApp.version — @Public() @AnyHost()
 *     @SiteSafe() @SkipThrottle(), NO @MobileApi; appVersionStatus, any failure → `ok`, cached 5 minutes);
 *   - find-center for the app (`commerce/signup/app-find-center.ts`: POST MOBILE_PATHS.publicApp.findCenter* —
 *     @SiteApi() @Public() @MobileApi(), OTP purpose `app_find_center`; CommerceModule gives OtpService).
 * A5 adds the directory job (`platform/app-directory/**`) only after the owner's and the lawyer's yes; `apps.directory`
 * stays false until then.
 */
import { Module } from '@nestjs/common';
import { AppFindCenterController, AppFindCenterService } from '../../commerce/signup/app-find-center.js';
import { CommerceModule } from '../../commerce/commerce.module.js';
import { AppVersionController } from './app-version.controller.js';
import { DesktopVersionController } from './desktop-version.controller.js';

@Module({
  imports: [CommerceModule],
  controllers: [AppVersionController, DesktopVersionController, AppFindCenterController],
  providers: [AppFindCenterService],
})
export class AppPublicModule {}
