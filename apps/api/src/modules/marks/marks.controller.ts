/**
 * The student page's «الدرجات» tab: the student's results (the same cards as the public page) and the private link
 * (show / copy with result:send; regenerate with student:update, never a teacher-limited user).
 */
import { Controller, ForbiddenException, HttpCode, Get, Param, ParseIntPipe, Post } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { canSendResults, isTeacherLimited, type ResultsLinkResponse, type StudentResultsData } from '@ecms/shared';
import { Can } from '../../auth/decorators.js';
import { apiError } from '../../core/http/errors.js';
import { can, ctx, currentTenant, currentUser, runInTx, tdb } from '../../core/tenancy/tenant-context.js';
import { actor, teacherScope } from '../billing/access.js';
import { audit } from '../billing/ledger.js';
import { one } from '../billing/sql.js';
import { newResultsToken, resultsPublicUrl, teacherHasStudent } from './results-link.js';
import { buildResults, resultsStudent } from './results.js';

const studentNotFound = () => apiError(404, 'student_not_found', { ar: 'هذا الطالب غير موجود', en: 'Student not found' });

/** May regenerate a student's results link: student:update and not teacher-limited. */
export function mayRegenerateResultsLink(): boolean {
  const u = currentUser();
  return can('student:update') && !isTeacherLimited(u);
}

@Controller('api/students')
export class MarksController {
  /**
   * GET /api/students/:id/results — student:read; a teacher-limited user sees the cards of their own groups only, and
   * gets the results link (every subject) only for a student of theirs (teacherHasStudent).
   */
  @Get(':studentId/results')
  @Can('student', 'read')
  async results(@Param('studentId', ParseIntPipe) studentId: number): Promise<StudentResultsData> {
    const lang = ctx().lang;
    const scope = teacherScope();
    const student = await resultsStudent(tdb(), { id: studentId }, lang);
    if (!student) throw studentNotFound();
    const data = await buildResults(tdb(), student, lang, { teacherId: scope });
    const mayLink = canSendResults(currentUser()) && (scope === null || (await teacherHasStudent(tdb(), student.id, scope)));
    return {
      ...data,
      student: { ...data.student, id: student.id },
      resultsUrl: mayLink ? resultsPublicUrl(currentTenant(), student.resultsToken) : null,
      canRegenerate: mayRegenerateResultsLink(),
    };
  }

  /**
   * POST /api/students/:id/results-link — a new token: the old link stops working at once. student:update, never a
   * teacher-limited user (the link shows every subject). Audited without the token.
   */
  @Post(':studentId/results-link')
  @Can('student', 'update')
  @HttpCode(200)
  async regenerate(@Param('studentId', ParseIntPipe) studentId: number): Promise<ResultsLinkResponse> {
    if (!mayRegenerateResultsLink()) throw new ForbiddenException({ code: 'forbidden', details: { permission: 'student:update' } });
    const who = actor();
    const token = newResultsToken();
    const row = await runInTx(async (tx) => {
      const r = await one<{ id: number }>(tx, sql`update students set results_token = ${token} where id = ${studentId} returning id`);
      if (r) await audit(tx, { userId: who.userId, model: 'student', recordId: r.id, action: 'update', changes: { resultsLink: 'regenerated' }, ip: who.ip });
      return r;
    });
    if (!row) throw studentNotFound();
    return { resultsUrl: resultsPublicUrl(currentTenant(), token) };
  }
}
