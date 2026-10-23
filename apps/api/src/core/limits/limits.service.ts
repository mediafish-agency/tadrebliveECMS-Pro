/**
 * LIMITS_RESOLVER (learning/contracts.ts) — L-A1's provider over core/limits/limits.ts: the effective value and source of
 * every limit key of a center (tenants.limits ?? the plan in force's plans.limits ?? LIMIT_DEFAULTS; Phase 10: + the
 * storage packs in force, source `addon` with `base` / `addon`). `bump()` after a console write drops the cached values
 * AND the TenantResolver's record (whose `limits` a request reads), so the next resolve — and the next request of that
 * center — sees the new values.
 */
import { Injectable, Optional } from '@nestjs/common';
import type { LimitKey } from '@ecms/shared';
import { TenantResolver } from '../tenancy/tenant-resolver.service.js';
import type { LimitsResolver } from '../../learning/contracts.js';
import { bumpTenantLimits, resolveTenantLimit, resolveTenantLimits, type EffectiveLimit } from './limits.js';

@Injectable()
export class LimitsService implements LimitsResolver {
  constructor(@Optional() private readonly tenants?: TenantResolver) {}

  resolve(tenantId: number, key: LimitKey): Promise<EffectiveLimit> {
    return resolveTenantLimit(tenantId, key);
  }

  all(tenantId: number): Promise<Record<LimitKey, EffectiveLimit>> {
    return resolveTenantLimits(tenantId);
  }

  bump(tenantId: number): void {
    bumpTenantLimits(tenantId);
    this.tenants?.invalidateTenant?.(tenantId);
  }
}
