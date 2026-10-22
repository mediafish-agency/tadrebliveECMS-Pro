/**
 * P8-A3 — push notifications (docs/PHASE8-APPS-PLAN.md §2.9; CONTRACTS «Phase 8 — step 0», «Phase 8 — P8-A3»):
 *   - `modules/push/**`: fcm-client.ts (FCM HTTP v1 over node:crypto: RS256 JWT, cached OAuth token, 4 in flight, 10 s),
 *     fcm-credentials.ts (the sealed service account), push-message.ts (loc-keys and ids only), push-outbox.ts (the
 *     writers), portal-events.ts (the portal producers), push-drain.ts (claim, re-check, send, retry, quiet hours, TTL),
 *     push-wake.ts (after-commit wake-ups, timers), push-sweep.job.ts (60 s), push-retention.ts (the daily pass);
 *   - push-register.controller.ts: PUT DEVICE_PATHS.currentPush (@AllowReadOnly, an `m:t:` token only) and
 *     PORTAL_APP_PATHS.{devicePush, pushPrefs};
 *   - `portal/data/portal-notifications.controller.ts`: PORTAL_APP_PATHS.notifications*.
 * At start it registers the producers' seams (hooks.ts: bus.ts publish() and the portal producers' one-line calls), the
 * chat listener (the Meta core's inbound event), the portal's access resolver for the drain's re-check, and the daily
 * retention. Everything is a no-op unless `apps.push` is on AND the center is listed (auth/apps-state.ts appsPushOn).
 */
import { Module, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { registerDailyCenterHook } from '../billing/monthly-billing.job.js';
import { PORTAL_ACCESS_RESOLVER, type PortalAccessResolver } from '../../portal/contracts.js';
import { PortalNotificationsController } from '../../portal/data/portal-notifications.controller.js';
import { onWaCoreEvent } from '../../whatsapp/core/wa-listeners.js';
import { registerPushHooks } from './hooks.js';
import { setPushAccessResolver } from './push-drain.js';
import { chatInbound, pushHooksImpl } from './push-producers.js';
import { PushRegisterController } from './push-register.controller.js';
import { purgeAppData } from './push-retention.js';
import { PushSweepJob } from './push-sweep.job.js';

/** The daily center pass (monthly-billing.job.ts): the app's retention. */
const appRetention = async (db: Parameters<typeof purgeAppData>[0]): Promise<void> => {
  await purgeAppData(db);
};

@Module({
  controllers: [PushRegisterController, PortalNotificationsController],
  providers: [PushSweepJob],
})
export class PushModule implements OnModuleInit, OnModuleDestroy {
  private offChat: (() => void) | null = null;

  constructor(private readonly moduleRef: ModuleRef) {}

  onModuleInit(): void {
    registerPushHooks(pushHooksImpl);
    this.offChat = onWaCoreEvent((e) => {
      if (e.type === 'inbound') void chatInbound(e).catch(() => undefined);
    });
    try {
      setPushAccessResolver(this.moduleRef.get<PortalAccessResolver>(PORTAL_ACCESS_RESOLVER, { strict: false }));
    } catch {
      setPushAccessResolver(null);
    }
    registerDailyCenterHook(appRetention);
  }

  onModuleDestroy(): void {
    registerPushHooks(null);
    this.offChat?.();
    this.offChat = null;
  }
}
