/**
 * P8-A1 — the staff side of the «ECMS Pro» app (docs/PHASE8-APPS-PLAN.md §2.1, §2.2, §2.4, §2.5; CONTRACTS «Phase 8 —
 * step 0»). EMPTY at step 0; A1 fills it:
 *   - `auth/mobile/**`: POST MOBILE_PATHS.staff.{login, refresh, logout, pair} — @Public() @MobileApi(), login and pair
 *     with `versionGate`;
 *   - `auth/devices.controller.ts`: DEVICE_PATHS.mine* (the PUT of DEVICE_PATHS.currentPush is A3's own controller,
 *     modules/push/push-register.controller.ts);
 *   - `modules/users/user-devices.controller.ts` + the kiosk pairing service: DEVICE_PATHS.user*, kioskPairing.
 * Providers the global guards need (JwtAuthGuard's device check) belong to AuthModule (A1's hunk there).
 */
import { Module } from '@nestjs/common';

@Module({})
export class AuthMobileModule {}
