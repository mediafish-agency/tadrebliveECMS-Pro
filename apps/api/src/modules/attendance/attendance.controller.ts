import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { cairoToday, canSeeBalances, type AttendanceSheet, type GuestCheckResponse, type SaveAttendanceResponse, type SessionCard } from '@ecms/shared';
import { Can } from '../../auth/decorators.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { can, ctx, currentUser, runInTx, tdb } from '../../core/tenancy/tenant-context.js';
import { actor, assertCanAny, teacherScope } from '../billing/access.js';
import { ymdSchema } from '../billing/billing.schemas.js';
import { attendanceSheet, dayCards, removeGuestMark, saveAttendance } from './attendance.service.js';
import { guestCheck } from './guests.js';

export const DayQuerySchema = z.object({ date: ymdSchema.optional() });

export const SaveAttendanceSchema = z.object({
  marks: z.array(z.object({
    studentId: z.number().int().positive(),
    status: z.enum(['present', 'absent', 'late', 'excused']),
    note: z.string().max(300).nullish(),
  })).max(500),
  /** students confirmed as guests on the sheet (see GuestCheckResponse) */
  guestsConfirmed: z.array(z.number().int().positive()).max(500).optional(),
});

/** One of studentId (record picker) or code (the student code / scan text). */
export const GuestCheckQuerySchema = z.object({
  studentId: z.coerce.number().int().positive().optional(),
  code: z.string().trim().min(1).max(100).optional(),
}).refine((q) => (q.studentId === undefined) !== (q.code === undefined), { message: 'student_or_code', path: ['studentId'] });

/** DELETE /api/sessions/:sessionId/attendance/:studentId */
export const RemoveGuestParamsSchema = z.object({
  sessionId: z.coerce.number().int().positive(),
  studentId: z.coerce.number().int().positive(),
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
    // phones / guardian only with student:read; balances never for teachers (canSeeBalances)
    return attendanceSheet(tdb(), sessionId, teacherScope(), ctx().lang, { contacts: can('student:read'), balances: canSeeBalances(currentUser()) });
  }

  /**
   * GET /api/sessions/:sessionId/guest-check?studentId=… | ?code=… — before marking a student who is not on the sheet
   * (another group's student: a free make-up visit). Same access as marking the sheet.
   */
  @Get('sessions/:sessionId/guest-check')
  @Can('attendance', 'mark')
  guestCheck(
    @Param('sessionId', ParseIntPipe) sessionId: number, @Query(new ZodPipe(GuestCheckQuerySchema)) q: z.infer<typeof GuestCheckQuerySchema>,
  ): Promise<GuestCheckResponse> {
    assertCanAny('attendance:mark');
    return guestCheck(tdb(), sessionId, q, teacherScope(), ctx().lang, { contacts: can('student:read') });
  }

  /** PUT /api/sessions/:sessionId/attendance — one batched upsert for the whole sheet. */
  @Put('sessions/:sessionId/attendance')
  @Can('attendance', 'mark')
  save(@Param('sessionId', ParseIntPipe) sessionId: number, @Body(new ZodPipe(SaveAttendanceSchema)) body: z.infer<typeof SaveAttendanceSchema>): Promise<SaveAttendanceResponse> {
    assertCanAny('attendance:mark');
    const scope = teacherScope();
    const { userId } = actor();
    return runInTx((tx) => saveAttendance(tx, sessionId, body.marks, scope, userId, body.guestsConfirmed ?? []));
  }

  /**
   * DELETE /api/sessions/:sessionId/attendance/:studentId — take a guest's mark off the sheet (204, also when there is
   * no mark). Same access as saving the sheet. 409 member_not_removable for a member, 409 session_cancelled.
   */
  @Delete('sessions/:sessionId/attendance/:studentId')
  @Can('attendance', 'mark')
  @HttpCode(204)
  async removeGuest(@Param(new ZodPipe(RemoveGuestParamsSchema)) p: z.infer<typeof RemoveGuestParamsSchema>): Promise<void> {
    assertCanAny('attendance:mark');
    const scope = teacherScope();
    const who = actor();
    await runInTx((tx) => removeGuestMark(tx, p.sessionId, p.studentId, scope, who));
  }
}
