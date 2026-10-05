import { Body, Controller, HttpCode, Param, ParseIntPipe, Post } from '@nestjs/common';
import { z } from 'zod';
import type { EnrollResponse } from '@ecms/shared';
import { Can } from '../../auth/decorators.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { apiError } from '../../core/http/errors.js';
import { runInTx } from '../../core/tenancy/tenant-context.js';
import { actor, assertCanAny, teacherScope } from '../billing/access.js';
import { ymdSchema } from '../billing/billing.schemas.js';
import { enrollStudents } from './enrollment.js';
import { generateSessions, loadGroupSchedule } from './sessions.js';

const id = z.number().int().positive();

export const EnrollSchema = z.object({
  studentIds: z.array(id).min(1).max(500),
  startDate: ymdSchema.optional(),
  planId: id.optional(),
  discountType: z.enum(['none', 'percent', 'fixed']).optional(),
  discountValue: z.number().min(0).max(1_000_000).optional(),
  discountReason: z.string().max(40).nullish(),
  waitlist: z.boolean().optional(),
}).refine((v) => v.discountType !== 'percent' || (v.discountValue ?? 0) <= 100, { message: 'v.discount_percent', path: ['discountValue'] });

export const GenerateSessionsSchema = z.object({
  from: ymdSchema.optional(),
  to: ymdSchema.optional(),
}).refine((v) => !v.from || !v.to || v.to >= v.from, { message: 'v.end_before_start', path: ['to'] });

@Controller('api/groups')
export class GroupsController {
  /** POST /api/groups/:id/enroll — per-student errors/warnings, capacity under a group row lock. */
  @Post(':id/enroll')
  @HttpCode(200)
  @Can('enrollment', 'create')
  enroll(@Param('id', ParseIntPipe) groupId: number, @Body(new ZodPipe(EnrollSchema)) body: z.infer<typeof EnrollSchema>): Promise<EnrollResponse> {
    assertCanAny('enrollment:create');
    const { userId } = actor();
    return runInTx((tx) => enrollStudents(tx, groupId, body, userId));
  }

  /** POST /api/groups/:id/sessions/generate — idempotent; returns how many sessions were created. */
  @Post(':id/sessions/generate')
  @HttpCode(200)
  @Can('session', 'create')
  generate(@Param('id', ParseIntPipe) groupId: number, @Body(new ZodPipe(GenerateSessionsSchema)) body: z.infer<typeof GenerateSessionsSchema>): Promise<{ created: number }> {
    assertCanAny('session:create');
    const scope = teacherScope();
    return runInTx(async (tx) => {
      if (scope !== null) {
        const g = await loadGroupSchedule(tx, groupId);
        if (g.teacherId !== scope) throw apiError(404, 'group_not_found', { ar: 'هذه المجموعة غير موجودة', en: 'Group not found' });
      }
      return { created: await generateSessions(tx, groupId, body ?? {}) };
    });
  }
}
