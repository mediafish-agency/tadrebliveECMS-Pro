/**
 * OWNER: M2 (sending). One-click sends through the center's WhatsApp Business (API.reminders.send / delivery; W1's
 * WaSendService). A second controller on `api/reminders` beside RemindersController (no path shared); the logic is
 * wa-send.service.ts. Like RemindersController, every handler guards itself FIRST (canLogReminder by kind —
 * reminders.access.ts — then the teacher scope and the allowed numbers in the service, exactly as POST /log).
 *
 *   POST send      ReminderSendRequest → ReminderSendResponse. @AllowReadOnly (a read_only center keeps messaging
 *                  guardians). The text is NEVER the client's: whatsapp/send/reminder-vars.ts computes the vars from the
 *                  DB (absenceReminderVars / dueReminderVars / resultReminderVars / examReminderVars) — window open
 *                  (`last_inbound_at` within 24 h): the center's own text (reminderTemplate + renderTemplate) as free text;
 *                  closed: the approved template (templateParams + templateMessage); Meta's 131047: once more as the
 *                  template. Refusals: 409 wa_use_link {kind} (the kind's mode is `link`: not active, paused, template not
 *                  approved, the daily cap reached — the web falls back to wa.me + /log at once), 409 wa_opted_out, 409
 *                  wa_recently_sent {sentAt} (WA_LIMITS.recentlySentMin, unless `force`), 409 wa_daily_cap {cap} (today's
 *                  accepted + queued API messages reached wa_settings.daily_cap — the web falls back like wa_use_link),
 *                  422 wa_no_number. The same `clientKey` answers the first send (`replayed: true`), never a second
 *                  message. Records: the
 *                  reminder_log row (`channel = 'wa_api'`, the rendered text, `wa_message_id`), the wa_messages row in the
 *                  number's conversation, the wa_outbox row (intent first; the worker sends). Status ticks: the
 *                  `wa_status` stream event.
 *   GET  delivery  ?logIds=1,2,3 → ReminderDeliveryResponse: the statuses of the caller's visible rows only (the history's
 *                  rules: a teacher-limited user their own sessions' / exams' rows, dues only with the money rule).
 */
import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ReminderDeliveryQuerySchema, ReminderSendSchema, type ReminderDeliveryResponse, type ReminderSendResponse } from '@ecms/shared';
import type { z } from 'zod';
import { AllowReadOnly } from '../../auth/decorators.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { currentTenant, tdb } from '../../core/tenancy/tenant-context.js';
import { actor, teacherScope } from '../../modules/billing/access.js';
import { assertLogReminder, assertReminderHistory, mayRemindDues } from '../../modules/reminders/reminders.access.js';
import { deliveryOf, sendReminder } from './wa-send.service.js';

@Controller('api/reminders')
export class WaSendController {
  @Post('send')
  @HttpCode(200)
  @AllowReadOnly()
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  send(@Body(new ZodPipe(ReminderSendSchema)) body: z.infer<typeof ReminderSendSchema>): Promise<ReminderSendResponse> {
    assertLogReminder(body.kind);
    return sendReminder(body, { tenant: currentTenant(), userId: actor().userId, teacherId: teacherScope() });
  }

  @Get('delivery')
  delivery(@Query(new ZodPipe(ReminderDeliveryQuerySchema)) q: z.infer<typeof ReminderDeliveryQuerySchema>): Promise<ReminderDeliveryResponse> {
    assertReminderHistory();
    return deliveryOf(tdb(), q.logIds, { teacherId: teacherScope(), dues: mayRemindDues() });
  }
}
