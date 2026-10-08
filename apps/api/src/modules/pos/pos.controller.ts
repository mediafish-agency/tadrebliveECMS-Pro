/**
 * The reception screen «شاشة الاستقبال» (pos.ts): the scan lookup, the student card and «ملخص اليوم». Any of POS_PERMS
 * opens the first two (each part of the card has its own rule: phones with student:read, exams with exam:mark, money
 * with canSeeBalances); the summary needs payment:collect or payment:refund and is never for a teacher-limited user.
 */
import { Controller, ForbiddenException, Get, Param, ParseIntPipe, Query } from '@nestjs/common';
import { z } from 'zod';
import {
  POS_LIMITS, POS_PERMS, cairoToday, canSeeBalances, isTeacherLimited,
  type CashierSummary, type PosLookupResponse, type PosStudentCard,
} from '@ecms/shared';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { can, ctx, currentTenant, currentUser, tdb } from '../../core/tenancy/tenant-context.js';
import { assertCanAny, teacherScope } from '../billing/access.js';
import { ymdSchema } from '../billing/billing.schemas.js';
import { studentNotFound } from '../attendance/guests.js';
import { cardStudent, studentCard, type CardOptions } from './card.js';
import { findCandidates } from './lookup.js';
import { cashierSummary } from './summary.js';

export const PosLookupQuerySchema = z.object({ q: z.string().trim().min(1).max(POS_LIMITS.queryMax) });
export const PosSummaryQuerySchema = z.object({ date: ymdSchema.optional() });

/** What the signed-in user may see on a card. */
function cardOptions(): CardOptions {
  const user = currentUser();
  return {
    lang: ctx().lang, teacherId: teacherScope(), contacts: can('student:read'), exams: can('exam:mark'), money: canSeeBalances(user),
    tenantId: currentTenant().id,
  };
}

@Controller('api/pos')
export class PosController {
  /** GET /api/pos/lookup?q= — candidates by code, national ID, phone or name; the card inline for a single match. */
  @Get('lookup')
  async lookup(@Query(new ZodPipe(PosLookupQuerySchema)) q: z.infer<typeof PosLookupQuerySchema>): Promise<PosLookupResponse> {
    assertCanAny(...POS_PERMS);
    const o = cardOptions();
    const found = await findCandidates(tdb(), q.q, o.lang, o.contacts);
    const only = found.candidates.length === 1 && !found.more ? found.candidates[0]! : null;
    return { query: q.q, ...found, card: only ? await studentCard(tdb(), only, o) : null };
  }

  /** GET /api/pos/students/:studentId — the student card. */
  @Get('students/:studentId')
  async student(@Param('studentId', ParseIntPipe) studentId: number): Promise<PosStudentCard> {
    assertCanAny(...POS_PERMS);
    const o = cardOptions();
    const student = await cardStudent(tdb(), studentId, o.lang, o.contacts);
    if (!student) throw studentNotFound();
    return studentCard(tdb(), student, o);
  }

  /** GET /api/pos/summary?date= — «ملخص اليوم» of the signed-in user (default today, Cairo). */
  @Get('summary')
  async summary(@Query(new ZodPipe(PosSummaryQuerySchema)) q: z.infer<typeof PosSummaryQuerySchema>): Promise<CashierSummary> {
    const user = currentUser();
    if (isTeacherLimited(user) || !(can('payment:collect') || can('payment:refund'))) {
      throw new ForbiddenException({ code: 'forbidden', details: { permission: 'payment:collect|payment:refund' } });
    }
    return cashierSummary(tdb(), { id: user.id, name: user.name }, q.date ?? cairoToday(), ctx().lang);
  }
}
