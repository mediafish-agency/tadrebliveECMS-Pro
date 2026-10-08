import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import {
  ATTENDANCE_WRITE_MODES, cairoToday, canLogReminder, canSeeBalances, canSendResults,
  type AttendanceSheet, type AttendanceWriteMode, type CheckInResponse, type GuestCheckResponse, type ReminderKind, type SaveAttendanceResponse,
  type SessionCard, type SessionLessonResponse, type StudentSessionMarksResponse,
} from '@ecms/shared';
import { Can } from '../../auth/decorators.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { can, ctx, currentTenant, currentUser, runInTx, tdb } from '../../core/tenancy/tenant-context.js';
import { actor, assertCanAny, teacherScope } from '../billing/access.js';
import { ymdSchema } from '../billing/billing.schemas.js';
import { attendanceSheet, checkInStudent, dayCards, removeGuestMark, saveAttendance, saveStudentMarks } from './attendance.service.js';
import { guestCheck } from './guests.js';
import { setSessionLesson } from './lessons.js';

export const DayQuerySchema = z.object({ date: ymdSchema.optional() });

/** A session mark: omitted = keep, null = clear; any finite number (out of range → marksRejected, never a 400). */
const sessionMark = z.number().finite().min(-1e6).max(1e6).nullish();

/** The WhatsApp kinds the sheet offers (absence on absent rows, marks on present ones). */
const SHEET_KINDS: readonly ReminderKind[] = ['absence', 'result', 'result_student'];

export const SaveAttendanceSchema = z.object({
  marks: z.array(z.object({
    studentId: z.number().int().positive(),
    status: z.enum(['present', 'absent', 'late', 'excused']),
    /** omitted = keep the stored note */
    note: z.string().max(300).nullish(),
    recitation: sessionMark,
    homework: sessionMark,
    /** AttendanceWriteMode (default 'set'); 'checkIn' writes present / late only */
    mode: z.enum(ATTENDANCE_WRITE_MODES as [AttendanceWriteMode, ...AttendanceWriteMode[]]).optional(),
  }).refine((m) => m.mode !== 'checkIn' || m.status === 'present' || m.status === 'late', { message: 'check_in_status', path: ['status'] })).max(500),
  /** students confirmed as guests on the sheet (see GuestCheckResponse) */
  guestsConfirmed: z.array(z.number().int().positive()).max(500).optional(),
});

/** POST /api/sessions/:sessionId/check-in (CheckInRequest). */
export const CheckInSchema = z.object({
  studentId: z.number().int().positive(),
  guestConfirmed: z.boolean().optional(),
  switchTo: z.enum(['present', 'late']).optional(),
});

/** PATCH /api/sessions/:sessionId/attendance/:studentId/marks (StudentSessionMarksRequest). */
export const StudentMarksSchema = z.object({ recitation: sessionMark, homework: sessionMark });

/** One of studentId (record picker) or code (the student code / scan text). */
export const GuestCheckQuerySchema = z.object({
  studentId: z.coerce.number().int().positive().optional(),
  code: z.string().trim().min(1).max(100).optional(),
}).refine((q) => (q.studentId === undefined) !== (q.code === undefined), { message: 'student_or_code', path: ['studentId'] });

/** PATCH /api/sessions/:sessionId/lesson — «رقم الحصة» (null clears it) and, when sent, «عنوان الدرس». */
export const SessionLessonSchema = z.object({
  lessonNo: z.number().int().min(1).max(32767).nullable(),
  topic: z.string().trim().max(200).nullish(),
});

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
    // phones / guardian only with student:read; balances never for teachers (canSeeBalances); results links with
    // result:send; the last message of each kind the user may log
    const user = currentUser();
    return attendanceSheet(tdb(), sessionId, teacherScope(), ctx().lang, {
      contacts: can('student:read'), balances: canSeeBalances(user),
      results: canSendResults(user) ? currentTenant() : null,
      logKinds: SHEET_KINDS.filter((k) => canLogReminder(user, k)),
    });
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

  /**
   * POST /api/sessions/:sessionId/check-in — one student checked in on a session of today (the reception screen). Same
   * access as marking the sheet. Never marks the session taken; a re-scan answers `already` (pos.ts CheckInResponse).
   */
  @Post('sessions/:sessionId/check-in')
  @Can('attendance', 'mark')
  @HttpCode(200)
  checkIn(@Param('sessionId', ParseIntPipe) sessionId: number, @Body(new ZodPipe(CheckInSchema)) body: z.infer<typeof CheckInSchema>): Promise<CheckInResponse> {
    assertCanAny('attendance:mark');
    const scope = teacherScope();
    const { userId } = actor();
    return runInTx((tx) => checkInStudent(tx, sessionId, body, scope, userId));
  }

  /**
   * PATCH /api/sessions/:sessionId/attendance/:studentId/marks — one student's «التسميع» / «الواجب» (omitted = keep, null =
   * clear); the status is never touched. Same access as marking the sheet; refusals in `marksRejected`.
   */
  @Patch('sessions/:sessionId/attendance/:studentId/marks')
  @Can('attendance', 'mark')
  studentMarks(
    @Param(new ZodPipe(RemoveGuestParamsSchema)) p: z.infer<typeof RemoveGuestParamsSchema>, @Body(new ZodPipe(StudentMarksSchema)) body: z.infer<typeof StudentMarksSchema>,
  ): Promise<StudentSessionMarksResponse> {
    assertCanAny('attendance:mark');
    const scope = teacherScope();
    return runInTx((tx) => saveStudentMarks(tx, p.sessionId, p.studentId, body, scope));
  }

  /**
   * PATCH /api/sessions/:sessionId/lesson — the session's lesson number (sessions with the same number in equivalent
   * groups are the same lesson) and title. Same access as marking the sheet: attendance:mark and the teacher scope
   * (a teacher needs no session:update); 404 outside it, 409 session_cancelled.
   */
  @Patch('sessions/:sessionId/lesson')
  @Can('attendance', 'mark')
  setLesson(
    @Param('sessionId', ParseIntPipe) sessionId: number, @Body(new ZodPipe(SessionLessonSchema)) body: z.infer<typeof SessionLessonSchema>,
  ): Promise<SessionLessonResponse> {
    assertCanAny('attendance:mark');
    const scope = teacherScope();
    const who = actor();
    return runInTx((tx) => setSessionLesson(tx, sessionId, body, scope, who));
  }
}
