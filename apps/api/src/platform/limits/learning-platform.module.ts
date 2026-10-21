/**
 * L-C1 — the console's limits and learning sections (platform/limits/**): GET/PUT LEARNING_PLATFORM_PATHS.tenantLimits(id)
 * (tenant:read / subscription:override, audited; tenant-limits.*), the plans' limits validation hunk
 * (commerce/plans/plans.hooks.ts: the whitelist, and every center's cached values dropped after a plan's limits change);
 * P2's jobs / usage pages are L-C2's. Imports LimitsModule (LIMITS_RESOLVER: bump() after a write).
 * (p9-0 created this file EMPTY; the owning work package fills it and keeps the class name. docs/CONTRACTS.md
 * «Phase 9 — step 0». LearningModule imports it: never edit learning/learning.module.ts.)
 */
import { Module } from '@nestjs/common';
import { LimitsModule } from '../../core/limits/limits.module.js';
import { TenantLimitsController } from './tenant-limits.controller.js';
import { TenantLimitsService } from './tenant-limits.service.js';

@Module({
  imports: [LimitsModule],
  controllers: [TenantLimitsController],
  providers: [TenantLimitsService],
})
export class LearningPlatformModule {}
