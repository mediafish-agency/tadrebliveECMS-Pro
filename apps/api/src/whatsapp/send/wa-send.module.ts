import { Logger, Module, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { OTP_CENTER_ROUTE } from '../../commerce/otp/otp-center-route.js';
import type { TenantConn, TenantRecord } from '../../db/types.js';
import { registerWaAutoHooks } from '../contracts.js';
import { drainWaCenter, type WaDrainOptions } from '../core/index.js';
import { registerWaDrainer } from '../core/wa-wake.js';
import { waAutoHookImpl, waAutoPreSend } from './wa-auto.js';
import { WaOtpCenterRoute } from './wa-otp-route.js';
import { WaSendController } from './wa-send.controller.js';

const log = new Logger('WaSend');

/**
 * A center's drain with the automatic sends' re-check first (wa-auto.ts waAutoPreSend), then M1's drain — so M1's worker
 * never claims an automatic send that was not checked against the data now. Interim: M1 has no pre-send hook; this wraps
 * the drainer M1 registered with wa-wake.ts (the M2 report's contract request asks M1 for `registerWaPreSend`).
 */
export async function drainWithAutoChecks(db: TenantConn, tenant: TenantRecord, o?: WaDrainOptions): ReturnType<typeof drainWaCenter> {
  await waAutoPreSend(db, tenant).catch((e: unknown) => {
    log.warn({ msg: 'automatic sends not checked', tenant: tenant.slug, err: e instanceof Error ? e.message.split('\n')[0] : String(e) });
  });
  return drainWaCenter(db, tenant, o);
}

/**
 * OWNER: M2 (sending) — `whatsapp/send/**`: reminder vars (reminder-vars.ts), API.reminders.send + delivery
 * (wa-send.controller.ts / wa-send.service.ts), the window / template choice (wa-body.ts), the automatic sends
 * (wa-auto.ts: registerWaAutoHooks — the calls are already placed — and the re-check before each send), the portal login
 * link send (wa-portal-link.ts), and the OTP_CENTER_ROUTE provider (wa-otp-route.ts: OtpService finds it with
 * `{ strict: false }`; M1 drops its readiness on every configuration change). Registered by WhatsAppModule (wa-0).
 */
@Module({
  controllers: [WaSendController],
  providers: [WaOtpCenterRoute, { provide: OTP_CENTER_ROUTE, useExisting: WaOtpCenterRoute }],
  exports: [OTP_CENTER_ROUTE, WaOtpCenterRoute],
})
export class WaSendModule implements OnModuleInit, OnModuleDestroy {
  onModuleInit(): void {
    registerWaAutoHooks(waAutoHookImpl);
    registerWaDrainer((db, tenant) => drainWithAutoChecks(db, tenant));
  }

  onModuleDestroy(): void {
    registerWaAutoHooks(null);
    registerWaDrainer((db, tenant) => drainWaCenter(db, tenant));
  }
}
