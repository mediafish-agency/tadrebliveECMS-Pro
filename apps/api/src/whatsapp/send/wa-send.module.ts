import { Module, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { OTP_CENTER_ROUTE } from '../../commerce/otp/otp-center-route.js';
import { registerWaAutoHooks } from '../contracts.js';
import { registerWaPreSend } from '../core/index.js';
import { waAutoHookImpl, waAutoPreSend } from './wa-auto.js';
import { WaOtpCenterRoute } from './wa-otp-route.js';
import { WaSendController } from './wa-send.controller.js';

/**
 * OWNER: M2 (sending) — `whatsapp/send/**`: reminder vars (reminder-vars.ts), API.reminders.send + delivery
 * (wa-send.controller.ts / wa-send.service.ts), the window / template choice (wa-body.ts), the automatic sends
 * (wa-auto.ts: registerWaAutoHooks — the calls are already placed — and the re-check before each send, M1's pre-send
 * hook registerWaPreSend: the drain runs it before claiming a center's rows), the portal login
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
    registerWaPreSend(waAutoPreSend);
  }

  onModuleDestroy(): void {
    registerWaAutoHooks(null);
    registerWaPreSend(null);
  }
}
