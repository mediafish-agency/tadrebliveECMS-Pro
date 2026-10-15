import { Module } from '@nestjs/common';
import { ChatController } from './chat.controller.js';

/**
 * OWNER: C1 (chat API) — `whatsapp/chat/**`: the list, search, matching, thread, compose, the media proxy, read / assign
 * / close / opt-out / delete, the badge (registerChatUnreadBadge in whatsapp/contracts.ts) and the stream emits
 * (notificationHub().broadcast(tenantId, 'chat', {c, k}, canReadChat streams)). Registered by WhatsAppModule (wa-0).
 */
@Module({
  controllers: [ChatController],
})
export class ChatModule {}
