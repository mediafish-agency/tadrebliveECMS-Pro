/**
 * OWNER: C1 (chat API). «المحادثات» — the inbox (CHAT_PATHS in chat.ts; W2's screens). wa-0 fixed the paths, the gate
 * (@ChatApi: 404 chat_disabled while the center's inbox is off), the permissions and the access tags; the bodies are C1's.
 * Reads: @Can('chat:read') + assertChatRead(). Writes: @Can('chat:reply') + assertChatReply() and @AllowReadOnly (a
 * read_only center keeps talking to its guardians; a billing_only one gets 402 from the access guard, a suspended one
 * 423). Never a teacher-limited user (403 before any read). Every change emits the thin `chat {c, k}` stream event to
 * canReadChat streams (chat-live.ts) and, when the unread count of open conversations may have changed, the badge hint
 * (NavBadges.chatUnread via chatUnreadBadge).
 *
 *   GET    conversations                 ?filter=&q=&cursor= → ChatConversationPage (chat-read.ts): newest activity
 *                                        first, 30 a page; `all` / `unread` / `mine` / `unassigned` = OPEN conversations,
 *                                        `closed` the closed ones; search: a student's name / code → their numbers, the
 *                                        number's digits, the WhatsApp profile name; matches = guardian_phone ∪ phone ∪
 *                                        whatsapp ∪ portal_contacts → {studentId, name, code, via, archived} only (live,
 *                                        batched, indexed); 422 validation for a cursor that is not ours.
 *   GET    conversations/:id             ChatConversationDto (404 chat_not_found).
 *   GET    conversations/:id/messages    ?before= → ChatMessagesPage: the newest 50 first, each page oldest first.
 *   POST   conversations/:id/messages    ChatSendRequest → ChatMessageDto (pending): text inside the window (409
 *                                        wa_window_closed), or an approved template the inbox may use (`contact`, about one
 *                                        of the conversation's matched students — 422 student_required / not_matched; 409
 *                                        wa_template_not_approved); 409 wa_paused, wa_daily_cap, wa_opted_out (a template
 *                                        to an opted-out number; free text answers them); the clientKey idempotent.
 *   POST   conversations/:id/media       multipart `file` (+ caption, clientKey) → ChatMessageDto: ≤ WA_LIMITS.mediaOutMaxBytes
 *                                        (413 wa_media_too_large), inside the window, the type SNIFFED against the
 *                                        allow-list (415 wa_media_type), private storage, then POST /{phone}/media.
 *   PATCH  conversations/:id             ChatPatchRequest → ChatConversationDto: assign (a chat:reply holder, else 422
 *                                        chat_assignee_invalid) / null = unassign, close / reopen, «إيقاف الرسائل لهذا
 *                                        الرقم» (wa_optouts; audited, the number masked).
 *   POST   conversations/:id/read        → ChatConversationDto: unread = 0; Meta's read receipt when `read_receipts`.
 *   POST   start                         ChatStartRequest → ChatConversationDto: the `contact` template to one of the
 *                                        student's own numbers (422 wa_no_number otherwise), the conversation (re)opened.
 *   DELETE conversations/:id             204 «حذف المحادثة»: whatsapp:manage (assertWaManage), the storage objects first
 *                                        (each proven gone, else 503 media_storage_unavailable and nothing deleted),
 *                                        audited with a masked number; @AllowReadOnly (it only takes away); @ChatErase:
 *                                        open while WhatsApp is available even with the inbox off (R5 Q2: erasure is
 *                                        always possible).
 *   GET    templates                     ChatTemplateOption[]: the approved templates the composer may use (`contact`).
 *   GET    assignees                     ChatUserRef[] «إسناد إلى»: whom PATCH accepts as assignTo (isChatAssignee: the active
 *                                        owner + chat:read ∧ chat:reply holders, never teacher-limited), by name;
 *                                        chat:reply (only a replier assigns).
 *   GET    media/:id                     the bytes, streamed from privateMedia() (chat-media.ts): the sniffed type,
 *                                        `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none';
 *                                        sandbox`, inline for images / audio / video, documents as attachments (a sanitized
 *                                        name), `Cache-Control: private, max-age=300` + `Vary: Authorization`; 404
 *                                        chat_media_not_found for anything not stored in THIS center. The SPA fetches it
 *                                        as a blob (never a URL with a token).
 */
import {
  type ArgumentsHost, BadRequestException, Body, Catch, Controller, Delete, type ExceptionFilter, Get, HttpCode, Param, ParseIntPipe, Patch,
  PayloadTooLargeException, Post, Query, Res, UploadedFile, UseFilters, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import {
  ChatListQuerySchema, ChatMessagesQuerySchema, ChatPatchSchema, ChatSendSchema, ChatStartSchema, WA_ERRORS, WA_LIMITS, canManageWhatsApp,
  type ChatConversationDto, type ChatConversationPage, type ChatMessageDto, type ChatMessagesPage, type ChatTemplateOption, type ChatUserRef,
} from '@ecms/shared';
import type { Response } from 'express';
import multer from 'multer';
import type { z } from 'zod';
import { AllowReadOnly, Can, ChatApi, ChatErase } from '../../auth/decorators.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { ctx, currentTenant, tdb, type AuthUser } from '../../core/tenancy/tenant-context.js';
import { assertChatRead, assertChatReply, assertWaManage } from '../wa-access.js';
import { sendChatMedia } from './chat-media.js';
import { getConversation, listConversations, listMessages } from './chat-read.js';
import { chatTemplateOptions } from './chat-templates.js';
import { listChatAssignees, markRead, patchConversation, removeConversation, sendMedia, sendMessage, startConversation, type ChatActor } from './chat-write.js';

/** Multer's limits surface as 413 / 400: answer them with the inbox's codes. */
@Catch(PayloadTooLargeException, BadRequestException)
class ChatUploadLimitFilter implements ExceptionFilter {
  catch(e: PayloadTooLargeException | BadRequestException, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    if (e instanceof PayloadTooLargeException) {
      const err = WA_ERRORS.wa_media_too_large;
      res.status(err.status).json({ statusCode: err.status, code: 'wa_media_too_large', message: err.message, details: { max: WA_LIMITS.mediaOutMaxBytes } });
      return;
    }
    const body = e.getResponse();
    if (typeof body === 'object' && body && 'code' in body) {
      res.status(400).json(body);
      return;
    }
    // an unexpected field / too many parts from multer
    res.status(422).json({ statusCode: 422, code: 'validation', issues: [{ path: 'file', code: 'multipart' }] });
  }
}

const actorOf = (u: AuthUser): ChatActor => ({ userId: u.id, ip: ctx().ip ?? null, manage: canManageWhatsApp(u) });

@ChatApi()
@Controller('api/chat')
export class ChatController {
  @Can('chat:read')
  @Get('conversations')
  list(@Query(new ZodPipe(ChatListQuerySchema)) q: z.infer<typeof ChatListQuerySchema>): Promise<ChatConversationPage> {
    const u = assertChatRead();
    return listConversations(tdb(), u.id, q);
  }

  @Can('chat:read')
  @Get('conversations/:id')
  conversation(@Param('id', ParseIntPipe) id: number): Promise<ChatConversationDto> {
    assertChatRead();
    return getConversation(tdb(), id);
  }

  @Can('chat:read')
  @Get('conversations/:id/messages')
  messages(@Param('id', ParseIntPipe) id: number, @Query(new ZodPipe(ChatMessagesQuerySchema)) q: z.infer<typeof ChatMessagesQuerySchema>): Promise<ChatMessagesPage> {
    assertChatRead();
    return listMessages(tdb(), id, q.before);
  }

  @Can('chat:reply')
  @AllowReadOnly()
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @Post('conversations/:id/messages')
  @HttpCode(200)
  send(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(ChatSendSchema)) body: z.infer<typeof ChatSendSchema>): Promise<ChatMessageDto> {
    const u = assertChatReply();
    return sendMessage(tdb(), currentTenant(), actorOf(u), id, body);
  }

  @Can('chat:reply')
  @AllowReadOnly()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('conversations/:id/media')
  @HttpCode(200)
  @UseFilters(ChatUploadLimitFilter)
  @UseInterceptors(FileInterceptor('file', {
    storage: multer.memoryStorage(), defParamCharset: 'utf8', limits: { fileSize: WA_LIMITS.mediaOutMaxBytes, files: 1, fields: 5, fieldSize: 4096 },
  }))
  upload(@Param('id', ParseIntPipe) id: number, @UploadedFile() file: Express.Multer.File | undefined, @Body() fields: Record<string, string>): Promise<ChatMessageDto> {
    const u = assertChatReply();
    return sendMedia(tdb(), currentTenant(), actorOf(u), id, file, fields);
  }

  @Can('chat:reply')
  @AllowReadOnly()
  @Patch('conversations/:id')
  patch(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(ChatPatchSchema)) body: z.infer<typeof ChatPatchSchema>): Promise<ChatConversationDto> {
    const u = assertChatReply();
    return patchConversation(tdb(), currentTenant(), actorOf(u), id, body);
  }

  @Can('chat:reply')
  @AllowReadOnly()
  @Post('conversations/:id/read')
  @HttpCode(200)
  read(@Param('id', ParseIntPipe) id: number): Promise<ChatConversationDto> {
    assertChatReply();
    return markRead(tdb(), currentTenant(), id);
  }

  @Can('chat:reply')
  @AllowReadOnly()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('start')
  @HttpCode(200)
  start(@Body(new ZodPipe(ChatStartSchema)) body: z.infer<typeof ChatStartSchema>): Promise<ChatConversationDto> {
    const u = assertChatReply();
    return startConversation(tdb(), currentTenant(), actorOf(u), body);
  }

  @Can('whatsapp:manage')
  @ChatErase()
  @AllowReadOnly()
  @Delete('conversations/:id')
  @HttpCode(204)
  async remove(@Param('id', ParseIntPipe) id: number): Promise<void> {
    const u = assertWaManage();
    await removeConversation(tdb(), currentTenant(), actorOf(u), id);
  }

  @Can('chat:read')
  @Get('templates')
  templates(): Promise<ChatTemplateOption[]> {
    assertChatRead();
    return chatTemplateOptions(tdb());
  }

  @Can('chat:reply')
  @Get('assignees')
  assignees(): Promise<ChatUserRef[]> {
    assertChatReply();
    return listChatAssignees(tdb());
  }

  @Can('chat:read')
  @Get('media/:id')
  async media(@Param('id', ParseIntPipe) id: number, @Res() res: Response): Promise<void> {
    assertChatRead();
    await sendChatMedia(tdb(), currentTenant().id, id, res);
  }
}
