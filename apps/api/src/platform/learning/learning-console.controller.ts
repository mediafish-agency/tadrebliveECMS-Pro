/**
 * L-C2 — the console's video routes (@ecms/shared LEARNING_PLATFORM_PATHS; docs/PHASE9-LMS-PLAN.md §4.7). @PlatformApi():
 * the console host. Reading is reading the centers (`tenant:read`: owner, sales, support, accounting); acting on a job is
 * managing a center's processing (`tenant:provision`: the owner and support — the plan's «centers:manage» mapped to the
 * existing permissions, as L-C1 did).
 *   GET  learning/jobs ?status&tenantId          LearningJobsResponse
 *   POST learning/jobs/:id/(retry|cancel|prioritize)  LearningJobRow (409 learning_job_state; audited)
 *   GET  learning/usage ?month=YYYY-MM           LearningUsageResponse (this Cairo month by default)
 *   GET  learning/usage.csv ?month=YYYY-MM       text/csv (UTF-8 with a BOM), an attachment
 */
import { Controller, Get, HttpCode, Param, ParseIntPipe, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import type { LearningJobRow, LearningJobsResponse, LearningUsageResponse } from '@ecms/shared';
import { Can, PlatformApi } from '../../auth/decorators.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { LearningConsoleService, type JobAction } from './learning-console.service.js';

const JobsQuerySchema = z.object({
  status: z.enum(['queued', 'leased', 'done', 'failed', 'cancelled']).optional(),
  tenantId: z.coerce.number().int().positive().optional(),
});
const MonthQuerySchema = z.object({ month: z.string().regex(/^20\d\d-(0[1-9]|1[0-2])$/).optional() });
const ActionSchema = z.enum(['retry', 'cancel', 'prioritize']);

@PlatformApi()
@Controller('api/platform/learning')
export class LearningConsoleController {
  constructor(private readonly console: LearningConsoleService) {}

  @Get('jobs')
  @Can('tenant', 'read')
  jobs(@Query(new ZodPipe(JobsQuerySchema)) q: z.infer<typeof JobsQuerySchema>): Promise<LearningJobsResponse> {
    return this.console.jobs(q);
  }

  @Post('jobs/:id/:action')
  @Can('tenant:provision')
  @HttpCode(200)
  action(@Param('id', ParseIntPipe) id: number, @Param('action', new ZodPipe(ActionSchema)) action: JobAction): Promise<LearningJobRow> {
    return this.console.action(id, action);
  }

  @Get('usage')
  @Can('tenant', 'read')
  usage(@Query(new ZodPipe(MonthQuerySchema)) q: z.infer<typeof MonthQuerySchema>): Promise<LearningUsageResponse> {
    return this.console.usage(q.month ?? LearningConsoleService.thisMonth());
  }

  @Get('usage.csv')
  @Can('tenant', 'read')
  async usageCsv(@Query(new ZodPipe(MonthQuerySchema)) q: z.infer<typeof MonthQuerySchema>, @Res() res: Response): Promise<void> {
    const month = q.month ?? LearningConsoleService.thisMonth();
    res.status(200).set({
      'content-type': 'text/csv; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
      'content-disposition': `attachment; filename="learning-usage-${month}.csv"`,
    }).send(await this.console.usageCsv(month));
  }
}
