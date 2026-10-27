import { Module } from '@nestjs/common';
import { CommerceModule } from '../../commerce/commerce.module.js';
import { PlatformModule } from '../platform.module.js';
import { WipeBilling } from './wipe-billing.js';
import { WipeJobs } from './wipe.jobs.js';
import { WipeService } from './wipe.service.js';

/**
 * «إعادة تهيئة المركز وحذفه» (@ecms/shared center-wipe.ts; platform/wipe/**): the wipe engine (WipeService: the request,
 * the in-process runner, resume) and its upkeep (WipeJobs: the boot resume, the hourly dump prune and storage re-check),
 * a delete's billing side (WipeBilling: CommerceModule's SubscriptionBilling and PlatformModule's SubscriptionsService).
 * Registered by AppModule.
 */
@Module({
  imports: [CommerceModule, PlatformModule],
  providers: [WipeService, WipeJobs, WipeBilling],
  exports: [WipeService, WipeJobs],
})
export class TenantWipeModule {}
