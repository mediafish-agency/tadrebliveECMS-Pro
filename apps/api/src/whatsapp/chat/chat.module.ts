import { Module, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { registerChatUnreadBadge } from '../contracts.js';
import { onWaCoreEvent } from '../core/index.js';
import { chatUnreadBadge, onCoreEvent } from './chat-live.js';
import { ChatController } from './chat.controller.js';

/**
 * OWNER: C1 (chat API) — `whatsapp/chat/**`: the list, search, matching, thread, compose, the media proxy, read / assign
 * / close / opt-out / delete, the badge (registerChatUnreadBadge in whatsapp/contracts.ts) and the stream emits
 * (notificationHub().broadcast(tenantId, 'chat', {c, k}) to canReadChat streams; M1's after-commit core events through
 * onWaCoreEvent). Inbound rows are M1's default sink (wa-inbound.ts storeInboundMessage: the conversation reopened, its
 * preview, unread + 1, the opt-out keywords) — the inbox reads them as they are. Registered by WhatsAppModule (wa-0).
 */
@Module({
  controllers: [ChatController],
})
export class ChatModule implements OnModuleInit, OnModuleDestroy {
  private off: (() => void) | null = null;

  onModuleInit(): void {
    registerChatUnreadBadge(chatUnreadBadge);
    this.off = onWaCoreEvent(onCoreEvent);
  }

  onModuleDestroy(): void {
    this.off?.();
    this.off = null;
    registerChatUnreadBadge(null);
  }
}
