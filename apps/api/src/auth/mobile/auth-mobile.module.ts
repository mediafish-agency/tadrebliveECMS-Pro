/**
 * P8-A1 — the staff side of the «ECMS Pro» app (docs/PHASE8-APPS-PLAN.md §2.1, §2.2, §2.4, §2.5; CONTRACTS «Phase 8 —
 * step 0»):
 *   - `auth/mobile/**`: POST MOBILE_PATHS.staff.{login, refresh, logout, pair} — @Public() @MobileApi(), login and pair
 *     with `versionGate` (mobile-auth.controller.ts / .service.ts; kiosk-pairing.ts; staff-devices.ts; devices.service.ts);
 *   - `auth/devices.controller.ts`: DEVICE_PATHS.mine* (the PUT of DEVICE_PATHS.currentPush is A3's own controller,
 *     modules/push/push-register.controller.ts);
 *   - `modules/users/user-devices.controller.ts` + the kiosk pairing service: DEVICE_PATHS.user*, kioskPairing.
 * What the global guards need lives in AuthModule (the throttler's `ip` throttler; JwtAuthGuard's device check is a
 * function of auth/mobile/staff-devices.ts).
 */
import { Module } from '@nestjs/common';
import { AuthModule } from '../auth.module.js';
import { DevicesController } from '../devices.controller.js';
import { UserDevicesController } from '../../modules/users/user-devices.controller.js';
import { MobileAuthController } from './mobile-auth.controller.js';
import { MobileAuthService } from './mobile-auth.service.js';

@Module({
  imports: [AuthModule],
  controllers: [MobileAuthController, DevicesController, UserDevicesController],
  providers: [MobileAuthService],
})
export class AuthMobileModule {}
