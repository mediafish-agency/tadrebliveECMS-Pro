import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Post, Put, Query } from '@nestjs/common';
import type { CreateExamsResponse, ExamGroupOption, ExamPublishResponse, ExamSheet, SaveExamResultsResponse } from '@ecms/shared';
import { Can } from '../../auth/decorators.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { can, ctx, currentTenant, currentUser, runInTx, tdb } from '../../core/tenancy/tenant-context.js';
import { actor, teacherScope } from '../billing/access.js';
import {
  CreateExamsSchema, ExamGroupsQuerySchema, SaveExamResultsSchema,
  type CreateExamsInput, type ExamGroupsQuery, type SaveExamResultsInput,
} from './exams.schemas.js';
import { createExams, examGroups, examSheet, saveExamResults, setExamPublished } from './exams.service.js';

/**
 * Exams «الاختبارات» (exams.service.ts). Every handler carries its own permission; a teacher-limited user is held to
 * their own groups (teacherScope: 404 outside it). Lists, edits and deletes of exams are the generic engine.
 */
@Controller('api/exams')
export class ExamsController {
  /** GET /api/exams/groups?groupId= — the group and its equivalent groups (same teacher, subject, grade), open, in scope. */
  @Get('groups')
  @Can('exam:create')
  groups(@Query(new ZodPipe(ExamGroupsQuerySchema)) q: ExamGroupsQuery): Promise<ExamGroupOption[]> {
    return examGroups(tdb(), q.groupId, teacherScope(), ctx().lang);
  }

  /** POST /api/exams — the same exam in 1–20 equivalent groups (one series). 201. */
  @Post()
  @Can('exam:create')
  create(@Body(new ZodPipe(CreateExamsSchema)) body: CreateExamsInput): Promise<CreateExamsResponse> {
    const scope = teacherScope();
    const who = actor();
    return runInTx((tx) => createExams(tx, body, scope, who));
  }

  /** GET /api/exams/:id/sheet — the exam, its other copies and its students. */
  @Get(':id/sheet')
  @Can('exam:read')
  sheet(@Param('id', ParseIntPipe) id: number): Promise<ExamSheet> {
    return examSheet(tdb(), id, teacherScope(), ctx().lang, { contacts: can('student:read'), user: currentUser(), tenant: currentTenant() });
  }

  /** PUT /api/exams/:id/results — save scores / «غائب» / notes (rows not saved come back in `rejected`). */
  @Put(':id/results')
  @Can('exam:mark')
  results(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(SaveExamResultsSchema)) body: SaveExamResultsInput): Promise<SaveExamResultsResponse> {
    const scope = teacherScope();
    const who = actor();
    return runInTx((tx) => saveExamResults(tx, id, body.results, scope, who));
  }

  /** POST /api/exams/:id/publish — «نشر النتائج». */
  @Post(':id/publish')
  @HttpCode(200)
  @Can('exam:update')
  publish(@Param('id', ParseIntPipe) id: number): Promise<ExamPublishResponse> {
    const scope = teacherScope();
    const who = actor();
    return runInTx((tx) => setExamPublished(tx, id, true, scope, who));
  }

  /** DELETE /api/exams/:id/publish — «إلغاء النشر». */
  @Delete(':id/publish')
  @Can('exam:update')
  unpublish(@Param('id', ParseIntPipe) id: number): Promise<ExamPublishResponse> {
    const scope = teacherScope();
    const who = actor();
    return runInTx((tx) => setExamPublished(tx, id, false, scope, who));
  }
}
