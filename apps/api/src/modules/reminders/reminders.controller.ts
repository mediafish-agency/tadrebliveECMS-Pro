import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { cairoToday, type AbsenceReminderRow, type DueReminderRow, type ReminderLogEntry } from '@ecms/shared';
import { AllowReadOnly, Can } from '../../auth/decorators.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { tdb } from '../../core/tenancy/tenant-context.js';
import { actor, teacherScope } from '../billing/access.js';
import { assertDuesReminders, assertLogReminder, assertReminderHistory, assertReminders, mayRemindDues } from './reminders.access.js';
import {
  AbsencesQuerySchema, DuesQuerySchema, HistoryQuerySchema, LogReminderSchema,
  type AbsencesQuery, type DuesQuery, type HistoryQuery, type LogReminderInput,
} from './reminders.schemas.js';
import { absenceRows, dueRows, logReminder, reminderHistory } from './reminders.service.js';

/**
 * WhatsApp messages: absences of a day, money due, the send log (also of the marks messages) and a student's history.
 * Every handler guards itself (no class-level permission: `log` accepts kinds with different rules, canLogReminder);
 * test/domain/reminders/reminders-guards.spec.ts checks that each one refuses a user without the permission before
 * touching the database.
 */
@Controller('api/reminders')
export class RemindersController {
  /** GET /api/reminders/absences?date=YYYY-MM-DD (default: today in Cairo). reminder:send; teachers: their own sessions. */
  @Get('absences')
  @Can('reminder:send')
  absences(@Query(new ZodPipe(AbsencesQuerySchema)) q: AbsencesQuery): Promise<AbsenceReminderRow[]> {
    assertReminders();
    return absenceRows(tdb(), q.date ?? cairoToday(), teacherScope());
  }

  /** GET /api/reminders/dues?scope=overdue|due — needs a money permission too; never for teacher-limited users. */
  @Get('dues')
  @Can('reminder:send')
  dues(@Query(new ZodPipe(DuesQuerySchema)) q: DuesQuery): Promise<DueReminderRow[]> {
    assertDuesReminders();
    return dueRows(tdb(), q.scope);
  }

  /**
   * POST /api/reminders/log — record a message that was just sent (the rendered text). Who may depends on the kind
   * (canLogReminder): absence = reminder:send or result:send; due = the dues rule; marks and exam kinds = result:send.
   */
  @Post('log')
  @HttpCode(201)
  // «اشتراك المركز» (§4.3): open in read_only — the message already left from the browser (WhatsApp); refusing only
  // its record would lose the history, not stop the message
  @AllowReadOnly()
  log(@Body(new ZodPipe(LogReminderSchema)) body: LogReminderInput): Promise<ReminderLogEntry> {
    assertLogReminder(body.kind);
    return logReminder(tdb(), body, { teacherId: teacherScope(), userId: actor().userId });
  }

  /**
   * GET /api/reminders/history?studentId=&limit= — newest first; reminder:send or result:send. Money reminders only for
   * users who may see money due (same rule as /dues); a teacher-limited user sees their own sessions' and exams' only.
   */
  @Get('history')
  history(@Query(new ZodPipe(HistoryQuerySchema)) q: HistoryQuery): Promise<ReminderLogEntry[]> {
    assertReminderHistory();
    return reminderHistory(tdb(), q.studentId, q.limit, { teacherId: teacherScope(), dues: mayRemindDues() });
  }
}
