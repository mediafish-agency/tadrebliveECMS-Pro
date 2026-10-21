/**
 * P8-A4 (+ P8-A5) — the app's public endpoints (docs/PHASE8-APPS-PLAN.md §2.8, §2.10; CONTRACTS «Phase 8 — step 0»).
 * EMPTY at step 0; A4 fills it: the version controller (GET MOBILE_PATHS.publicApp.version — @Public() @AnyHost()
 * @SiteSafe() @SkipThrottle(), NO @MobileApi; appVersionStatus, any failure → `ok`), find-center for the app
 * (`commerce/signup/app-find-center.ts`: POST MOBILE_PATHS.publicApp.findCenter* — @SiteApi() @Public() @MobileApi(), OTP
 * purpose `app_find_center`). A5 adds the directory job (`platform/app-directory/**`) only after the owner's and the
 * lawyer's yes; `apps.directory` stays false until then.
 */
import { Module } from '@nestjs/common';

@Module({})
export class AppPublicModule {}
