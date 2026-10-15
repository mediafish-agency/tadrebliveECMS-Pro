import { Module, type OnModuleInit } from '@nestjs/common';
import { registerDailyCenterHook } from '../modules/billing/monthly-billing.job.js';
import { ChatModule } from './chat/chat.module.js';
import { WaCoreModule } from './core/wa-core.module.js';
import { purgeWhatsappData } from './retention.js';
import { WaSendModule } from './send/wa-send.module.js';

/** The daily center pass (monthly-billing.job.ts): P's retention (whatsapp/retention.ts). */
const whatsappRetention = async (db: Parameters<typeof purgeWhatsappData>[0], t: { id: number }): Promise<void> => {
  await purgeWhatsappData(db, t.id);
};

/**
 * «واتساب للأعمال» + «المحادثات» (docs/PHASE5-PLAN.md; Phase 5, wa-0's frame). The lead's: the gate (WaGateGuard, global
 * in AuthModule), the state (wa-state.ts: BootResponse.whatsapp), the seams (contracts.ts), the access helpers, the
 * retention hook; M1's WaCoreModule (Meta core: settings, webhook, templates, worker), M2's WaSendModule (one-click and
 * automatic sends, the OTP center route), C1's ChatModule (the inbox). Registered in AppModule.
 */
@Module({
  imports: [WaCoreModule, WaSendModule, ChatModule],
})
export class WhatsAppModule implements OnModuleInit {
  onModuleInit(): void {
    registerDailyCenterHook(whatsappRetention);
  }
}
