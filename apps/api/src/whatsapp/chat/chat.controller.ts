/**
 * OWNER: C1 (chat API). «المحادثات» — the inbox (CHAT_PATHS in chat.ts; W2's screens). wa-0 fixed the paths, the gate
 * (@ChatApi: 404 chat_disabled while the center's inbox is off), the permissions and the access tags; the bodies are C1's.
 * Reads: @Can('chat:read') + assertChatRead(). Writes: @Can('chat:reply') + assertChatReply() and @AllowReadOnly (a
 * read_only center keeps talking to its guardians; a billing_only one gets 402 from the access guard). Never a
 * teacher-limited user. Every change emits the thin `chat {c, k}` stream event to canReadChat streams (hub.broadcast)
 * and refreshes the badge (NavBadges.chatUnread via chatUnreadBadge).
 *
 *   GET    conversations                 ?filter=&q=&cursor= → ChatConversationPage (search: a student's name → their
 *                                        numbers, phone digits, the profile name; matches = guardian_phone ∪ phone ∪
 *                                        whatsapp ∪ portal_contacts → {studentId, name, code, via, archived} only; live,
 *                                        batched, indexed).
 *   GET    conversations/:id             ChatConversationDto.
 *   GET    conversations/:id/messages    ?before= → ChatMessagesPage (oldest first).
 *   POST   conversations/:id/messages    ChatSendRequest → ChatMessageDto: text inside the window (409 wa_window_closed),
 *                                        or an approved template (409 wa_template_not_approved); 409 wa_paused, wa_opted_out
 *                                        (a template to an opted-out number; free text answers them), the clientKey
 *                                        idempotent.
 *   POST   conversations/:id/media       multipart `file` (+ caption, clientKey) → ChatMessageDto: ≤ WA_LIMITS.mediaOutMaxBytes
 *                                        (413 wa_media_too_large), the type SNIFFED against the allow-list (415
 *                                        wa_media_type), private storage, then POST /{phone}/media.
 *   PATCH  conversations/:id             ChatPatchRequest: assign (a chat:reply holder, else 422 chat_assignee_invalid),
 *                                        close / reopen, «إيقاف الرسائل لهذا الرقم» (wa_optouts).
 *   POST   conversations/:id/read        → ChatConversationDto: unread = 0; Meta's read receipt when `read_receipts`.
 *   POST   start                         ChatStartRequest → ChatConversationDto: the `contact` template to one of the
 *                                        student's own numbers (422 wa_no_number otherwise).
 *   DELETE conversations/:id             204 «حذف المحادثة»: whatsapp:manage (assertWaManage), the storage objects first,
 *                                        audited with a masked phone; @AllowReadOnly (it only takes away).
 *   GET    templates                     ChatTemplateOption[]: the approved templates the composer may use.
 *   GET    media/:id                     the bytes, streamed from privateMedia(): `X-Content-Type-Options: nosniff`,
 *                                        `Content-Security-Policy: sandbox`, documents as attachments, no-store; the SPA
 *                                        fetches it as a blob (never a URL with a token).
 */
import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Patch, Post, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import {
  ChatListQuerySchema, ChatMessagesQuerySchema, ChatPatchSchema, ChatSendSchema, ChatStartSchema, WA_LIMITS,
  type ChatConversationDto, type ChatConversationPage, type ChatMessageDto, type ChatMessagesPage, type ChatTemplateOption,
} from '@ecms/shared';
import type { Response } from 'express';
import multer from 'multer';
import type { z } from 'zod';
import { AllowReadOnly, Can, ChatApi } from '../../auth/decorators.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { assertChatRead, assertChatReply, assertWaManage } from '../wa-access.js';
import { waNotImplemented } from '../wa-http.js';

@ChatApi()
@Controller('api/chat')
export class ChatController {
  @Can('chat:read')
  @Get('conversations')
  list(@Query(new ZodPipe(ChatListQuerySchema)) _q: z.infer<typeof ChatListQuerySchema>): Promise<ChatConversationPage> {
    assertChatRead();
    throw waNotImplemented();
  }

  @Can('chat:read')
  @Get('conversations/:id')
  conversation(@Param('id', ParseIntPipe) _id: number): Promise<ChatConversationDto> {
    assertChatRead();
    throw waNotImplemented();
  }

  @Can('chat:read')
  @Get('conversations/:id/messages')
  messages(@Param('id', ParseIntPipe) _id: number, @Query(new ZodPipe(ChatMessagesQuerySchema)) _q: z.infer<typeof ChatMessagesQuerySchema>): Promise<ChatMessagesPage> {
    assertChatRead();
    throw waNotImplemented();
  }

  @Can('chat:reply')
  @AllowReadOnly()
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @Post('conversations/:id/messages')
  @HttpCode(200)
  send(@Param('id', ParseIntPipe) _id: number, @Body(new ZodPipe(ChatSendSchema)) _body: z.infer<typeof ChatSendSchema>): Promise<ChatMessageDto> {
    assertChatReply();
    throw waNotImplemented();
  }

  @Can('chat:reply')
  @AllowReadOnly()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('conversations/:id/media')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file', { storage: multer.memoryStorage(), limits: { fileSize: WA_LIMITS.mediaOutMaxBytes, files: 1, fields: 5 } }))
  upload(@Param('id', ParseIntPipe) _id: number, @UploadedFile() _file: Express.Multer.File | undefined, @Body() _fields: Record<string, string>): Promise<ChatMessageDto> {
    assertChatReply();
    throw waNotImplemented();
  }

  @Can('chat:reply')
  @AllowReadOnly()
  @Patch('conversations/:id')
  patch(@Param('id', ParseIntPipe) _id: number, @Body(new ZodPipe(ChatPatchSchema)) _body: z.infer<typeof ChatPatchSchema>): Promise<ChatConversationDto> {
    assertChatReply();
    throw waNotImplemented();
  }

  @Can('chat:reply')
  @AllowReadOnly()
  @Post('conversations/:id/read')
  @HttpCode(200)
  read(@Param('id', ParseIntPipe) _id: number): Promise<ChatConversationDto> {
    assertChatReply();
    throw waNotImplemented();
  }

  @Can('chat:reply')
  @AllowReadOnly()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('start')
  @HttpCode(200)
  start(@Body(new ZodPipe(ChatStartSchema)) _body: z.infer<typeof ChatStartSchema>): Promise<ChatConversationDto> {
    assertChatReply();
    throw waNotImplemented();
  }

  @Can('whatsapp:manage')
  @AllowReadOnly()
  @Delete('conversations/:id')
  @HttpCode(204)
  remove(@Param('id', ParseIntPipe) _id: number): Promise<void> {
    assertWaManage();
    throw waNotImplemented();
  }

  @Can('chat:read')
  @Get('templates')
  templates(): Promise<ChatTemplateOption[]> {
    assertChatRead();
    throw waNotImplemented();
  }

  @Can('chat:read')
  @Get('media/:id')
  media(@Param('id', ParseIntPipe) _id: number, @Res() _res: Response): Promise<void> {
    assertChatRead();
    throw waNotImplemented();
  }
}
