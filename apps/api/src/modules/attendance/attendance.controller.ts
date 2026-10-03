import { Body, Controller, Get, Param, ParseIntPipe, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { cairoToday, type AttendanceSheet, type SaveAttendanceResponse, type SessionCard } from '@ecms/shared';
import { Can } from '../../auth/decorators.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { ctx, runInTx, tdb } from '../../core/tenancy/tenant-context.js';
import { actor, assertCanAny, teacherScope } from '../billing/access.js';
import { ymdSchema } from '../billing/billing.schemas.js';
import { attendanceSheet, dayCards, saveAttendance } from './attendance.service.js';

export const DayQuerySchema = z.object({ date: ymdSchema.optional() });

export const SaveAttendanceSchema = z.object({
  marks: z.array(z.object({
    studentId: z.number().int().positive(),
    status: z.enum(['present', 'absent', 'late', 'excused']),
    note: z.string().max(300).nullish(),
  })).max(500),
});

@Controller('api')
export class AttendanceController {
  /** GET /api/attendance/day?date=YYYY-MM-DD (default: today in Cairo). */
  @Get('attendance/day')
  day(@Query(new ZodPipe(DayQuerySchema)) q: z.infer<typeof DayQuerySchema>): Promise<SessionCard[]> {
    assertCanAny('attendance:mark', 'session:read');
    return dayCards(tdb(), q.date ?? cairoToday(), teacherScope(), ctx().lang);
  }

  /** GET /api/sessions/:sessionId/sheet */
  @Get('sessions/:sessionId/sheet')
  sheet(@Param('sessionId', ParseIntPipe) sessionId: number): Promise<AttendanceSheet> {
    assertCanAny('attendance:mark', 'attendance:read', 'session:read');
    return attendanceSheet(tdb(), sessionId, teacherScope(), ctx().lang);
  }

  /** PUT /api/sessions/:sessionId/attendance — one batched upsert for the whole sheet. */
  @Put('sessions/:sessionId/attendance')
  @Can('attendance', 'mark')
  save(@Param('sessionId', ParseIntPipe) sessionId: number, @Body(new ZodPipe(SaveAttendanceSchema)) body: z.infer<typeof SaveAttendanceSchema>): Promise<SaveAttendanceResponse> {
    assertCanAny('attendance:mark');
    const scope = teacherScope();
    const { userId } = actor();
    return runInTx((tx) => saveAttendance(tx, sessionId, body.marks, scope, userId));
  }
}
