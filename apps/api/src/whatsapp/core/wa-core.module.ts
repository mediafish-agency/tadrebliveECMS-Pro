import { Module } from '@nestjs/common';
import { WaHookController } from './wa-hook.controller.js';
import { WaSettingsController } from './wa-settings.controller.js';
import { WaTemplatesController } from './wa-templates.controller.js';

/**
 * OWNER: M1 (Meta core) — `whatsapp/core/**`: the Graph client (WA_GRAPH_URL / WA_GRAPH_VERSION; `Authorization` stripped
 * from every error), the settings (test-then-seal, the route), the webhook (verifier, raw-event store, processor), the
 * outbox worker + wake + 30 s sweep (≤ 2 centers at once; the lms-worker pattern), templates submit / sync, media in /
 * out, pause / probe, the four notifications; `cli/wa-*`. Registered by WhatsAppModule (wa-0). wa-0's skeletons answer
 * 501 with their final paths, gates and permissions.
 */
@Module({
  controllers: [WaHookController, WaSettingsController, WaTemplatesController],
})
export class WaCoreModule {}
