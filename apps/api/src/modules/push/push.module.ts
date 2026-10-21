/**
 * P8-A3 — push notifications (docs/PHASE8-APPS-PLAN.md §2.9; CONTRACTS «Phase 8 — step 0»). EMPTY at step 0; A3 fills it:
 *   - `modules/push/**`: fcm-client over node:crypto, push-outbox / push-wake / push-drain / push-sweep.job,
 *     portal-events, the staff hook registered into bus.ts's pushHooks;
 *   - `modules/push/push-register.controller.ts`: PUT DEVICE_PATHS.currentPush (@AllowReadOnly, an `m:t:` token only)
 *     and PORTAL_APP_PATHS.{devicePush, pushPrefs};
 *   - `portal/data/portal-notifications.controller.ts`: PORTAL_APP_PATHS.notifications*.
 * Everything is a no-op unless `apps.push` is on AND the center is listed (auth/apps-state.ts appsPushOn).
 */
import { Module } from '@nestjs/common';

@Module({})
export class PushModule {}
