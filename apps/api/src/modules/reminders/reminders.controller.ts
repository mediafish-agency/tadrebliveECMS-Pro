import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { cairoToday, type AbsenceReminderRow, type DueReminderRow, type ReminderLogEntry } from '@ecms/shared';
import { Can } from '../../auth/decorators.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { tdb } from '../../core/tenancy/tenant-context.js';
import { actor, teacherScope } from '../billing/access.js';
import { assertDuesReminders, assertReminders, mayRemindDues } from './reminders.access.js';
import {
  AbsencesQuerySchema, DuesQuerySchema, HistoryQuerySchema, LogReminderSchema,
  type AbsencesQuery, type DuesQuery, type HistoryQuery, type LogReminderInput,
} from './reminders.schemas.js';
import { absenceRows, dueRows, logReminder, reminderHistory } from './reminders.service.js';

/** WhatsApp reminders to guardians: absences of a day, money due, and the send log. Permission `reminder:send`. */
@Controller('api/reminders')
@Can('reminder:send')
export class RemindersController {
  /** GET /api/reminders/absences?date=YYYY-MM-DD (default: today in Cairo). Teachers: their own sessions only. */
  @Get('absences')
  absences(@Query(new ZodPipe(AbsencesQuerySchema)) q: AbsencesQuery): Promise<AbsenceReminderRow[]> {
    assertReminders();
    return absenceRows(tdb(), q.date ?? cairoToday(), teacherScope());
  }

  /** GET /api/reminders/dues?scope=overdue|due — needs a money permission too; never for teacher-limited users. */
  @Get('dues')
  dues(@Query(new ZodPipe(DuesQuerySchema)) q: DuesQuery): Promise<DueReminderRow[]> {
    assertDuesReminders();
    return dueRows(tdb(), q.scope);
  }

  /** POST /api/reminders/log — record a reminder that was just sent (the rendered text). */
  @Post('log')
  @HttpCode(201)
  log(@Body(new ZodPipe(LogReminderSchema)) body: LogReminderInput): Promise<ReminderLogEntry> {
    if (body.kind === 'due') assertDuesReminders();
    else assertReminders();
    return logReminder(tdb(), body, { teacherId: teacherScope(), userId: actor().userId });
  }

  /**
   * GET /api/reminders/history?studentId=&limit= — newest first. Money reminders only for users who may see money due
   * (same rule as /dues); a teacher-limited user sees the absences of their own sessions only.
   */
  @Get('history')
  history(@Query(new ZodPipe(HistoryQuerySchema)) q: HistoryQuery): Promise<ReminderLogEntry[]> {
    assertReminders();
    return reminderHistory(tdb(), q.studentId, q.limit, { teacherId: teacherScope(), dues: mayRemindDues() });
  }
}
