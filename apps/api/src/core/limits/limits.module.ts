/**
 * L-A1 — the limits resolver (core/limits/**): provides and EXPORTS LIMITS_RESOLVER (learning/contracts.ts), reading
 * tenants.limits and the active plan's plans.limits through @ecms/shared resolveLimitValue, cached per center for
 * LIMITS_CACHE_TTL_MS (limits.ts; bump() after a console write). The same cache serves code outside injection
 * (cms/center/media.service.ts quotaLimits(): the site-media quota through the resolver).
 * (p9-0 created this file EMPTY; the owning work package fills it and keeps the class name. docs/CONTRACTS.md
 * «Phase 9 — step 0». LearningModule imports it: never edit learning/learning.module.ts.)
 */
import { Module } from '@nestjs/common';
import { LIMITS_RESOLVER } from '../../learning/contracts.js';
import { LimitsService } from './limits.service.js';

@Module({
  providers: [{ provide: LIMITS_RESOLVER, useClass: LimitsService }],
  exports: [LIMITS_RESOLVER],
})
export class LimitsModule {}
