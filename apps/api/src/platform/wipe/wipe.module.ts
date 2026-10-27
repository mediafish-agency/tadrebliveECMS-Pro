import { Module } from '@nestjs/common';
import { WipeJobs } from './wipe.jobs.js';
import { WipeService } from './wipe.service.js';

/**
 * «إعادة تهيئة المركز وحذفه» (@ecms/shared center-wipe.ts; platform/wipe/**): the wipe engine (WipeService: the request,
 * the in-process runner, resume) and its upkeep (WipeJobs: the boot resume, the hourly dump prune and storage re-check).
 * Registered by AppModule.
 */
@Module({
  providers: [WipeService, WipeJobs],
  exports: [WipeService, WipeJobs],
})
export class TenantWipeModule {}
