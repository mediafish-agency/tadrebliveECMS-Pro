/**
 * L-A1 — the limits resolver (core/limits/**): provides and EXPORTS LIMITS_RESOLVER (learning/contracts.ts), reading tenants.limits and the active plan's plans.limits through @ecms/shared resolveLimitValue, cached with the tenant record (bump() after a console write).
 * (p9-0 created this file EMPTY; the owning work package fills it and keeps the class name. docs/CONTRACTS.md
 * «Phase 9 — step 0». LearningModule imports it: never edit learning/learning.module.ts.)
 */
import { Module } from '@nestjs/common';

@Module({})
export class LimitsModule {}
