/**
 * Staff routes of protected video (L-V1; docs/PHASE9-LMS-PLAN.md §4.2, §4.3): @LearningStaff() (404 learn_disabled
 * until the platform lists the center) + @Can; writes untagged (402 in read_only).
 *   POST media/:id/retry    learning:teach  → LrnMediaDto: a FAILED video back to the queue (its attempts reset); the
 *                           record rule is «ملفات التعلّم»'s (a teacher-limited user's own files)
 */
import { Controller, HttpCode, Param, ParseIntPipe, Post } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { LrnMediaDto } from '@ecms/shared';
import { Can, LearningStaff } from '../../auth/decorators.js';
import { ctx, currentTenant, tdb } from '../../core/tenancy/tenant-context.js';
import { authorScope } from '../authoring/scope.js';
import { learnError } from '../learning-http.js';
import { LearningMediaService } from '../media/media.service.js';
import { exec, first } from './sql-util.js';
import { enqueueVideo } from './video-jobs.js';
import { videoStore } from './video-store.js';

@LearningStaff()
@Controller('api/learning')
export class VideoStaffController {
  constructor(private readonly media: LearningMediaService) {}

  @Post('media/:id/retry') @Can('learning:teach')
  @HttpCode(200)
  async retry(@Param('id', ParseIntPipe) id: number): Promise<LrnMediaDto> {
    const s = authorScope();
    // the record rule and the DTO are «ملفات التعلّم»'s (404 for another teacher's file)
    const before = await this.media.get(id);
    if (before.kind !== 'video' || before.status !== 'failed') throw learnError('learn_item_not_found');
    if (!ctx().learning?.video || !videoStore()) throw learnError('learn_video_off');
    const m = await first<{ srcKey: string | null }>(tdb(), sql`select src_key as "srcKey" from lrn_media where id = ${id}`);
    if (!m?.srcKey) throw learnError('learn_file_invalid');
    await exec(tdb(), sql`update lrn_media set status = 'uploaded', failure = null, updated_at = now(), updated_by = ${s.userId} where id = ${id} and status = 'failed'`);
    await enqueueVideo(tdb(), currentTenant(), id);
    return this.media.get(id);
  }
}
