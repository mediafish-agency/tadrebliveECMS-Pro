/**
 * «إعدادات التعلّم» (L-A1): @LearningStaff() — 404 learn_disabled until the platform lists the center.
 *   GET  settings               learning:teach   → LrnSettingsDto
 *   PUT  settings               learning:manage  LrnSettingsWrite (strict; 422 validation) → LrnSettingsDto; 409
 *                                                learn_processor_notice_required {current} / learn_portal_closed when
 *                                                switching on; 403 learn_manage_only for a teacher-limited user
 *   POST settings/accept-notice learning:manage  LrnAcceptNoticeRequest → LrnSettingsDto; the OWNER only (403
 *                                                learn_owner_only); another version 409 learn_processor_notice_required
 *   GET  usage                  learning:teach   → LrnUsageDto
 * Writes are untagged: 402 subscription_read_only while the center is read_only (D17: staff writes wait).
 */
import { Body, Controller, Get, HttpCode, Inject, Post, Put } from '@nestjs/common';
import type { LrnSettingsDto, LrnUsageDto } from '@ecms/shared';
import type { z } from 'zod';
import { Can, LearningStaff } from '../../auth/decorators.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { currentTenant, currentUser, tdb } from '../../core/tenancy/tenant-context.js';
import { LIMITS_RESOLVER, type LimitsResolver } from '../contracts.js';
import { assertManage, lrnViewer } from './common.js';
import { LrnAcceptNoticeSchema, LrnSettingsWriteSchema } from './schemas.js';
import { acceptProcessorAddendum, learningUsage, saveLrnSettings, settingsDto } from './settings.service.js';

@LearningStaff()
@Controller('api/learning')
export class LearningSettingsController {
  constructor(@Inject(LIMITS_RESOLVER) private readonly limits: LimitsResolver) {}

  @Get('settings')
  @Can('learning:teach')
  get(): Promise<LrnSettingsDto> {
    return settingsDto(tdb(), currentTenant());
  }

  @Put('settings')
  @Can('learning:manage')
  put(@Body(new ZodPipe(LrnSettingsWriteSchema)) body: z.infer<typeof LrnSettingsWriteSchema>): Promise<LrnSettingsDto> {
    assertManage(lrnViewer());
    return saveLrnSettings(currentTenant(), body);
  }

  @Post('settings/accept-notice')
  @Can('learning:manage')
  @HttpCode(200)
  accept(@Body(new ZodPipe(LrnAcceptNoticeSchema)) body: z.infer<typeof LrnAcceptNoticeSchema>): Promise<LrnSettingsDto> {
    return acceptProcessorAddendum(currentTenant(), body.version, currentUser().isOwner);
  }

  @Get('usage')
  @Can('learning:teach')
  usage(): Promise<LrnUsageDto> {
    return learningUsage(tdb(), currentTenant().id, this.limits);
  }
}
