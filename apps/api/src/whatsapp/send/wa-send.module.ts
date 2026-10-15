import { Module } from '@nestjs/common';
import { WaSendController } from './wa-send.controller.js';

/**
 * OWNER: M2 (sending) — `whatsapp/send/**`: reminder vars, API.reminders.send + delivery, the window / template choice,
 * the automatic sends (registerWaAutoHooks in whatsapp/contracts.ts; the calls are already placed), the portal login
 * link send; and its OTP_CENTER_ROUTE provider (commerce/otp/otp-center-route.ts: OtpService finds it with
 * `{ strict: false }`). Registered by WhatsAppModule (wa-0).
 */
@Module({
  controllers: [WaSendController],
})
export class WaSendModule {}
