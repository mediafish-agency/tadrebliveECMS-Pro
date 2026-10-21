/**
 * L-C1 — LEARNING_PLATFORM_PATHS.tenantLimits(id): a center's limits in the console (TenantLimitsDto). Reading them is
 * reading the center (`tenant:read`); changing them is a commercial override of what the center's plan gives, so it is
 * `subscription:override` (the owner and accounting) — the plan's «centers:manage» mapped to the existing permissions.
 */
import { Body, Controller, Get, Param, ParseIntPipe, Put } from '@nestjs/common';
import type { TenantLimitsDto } from '@ecms/shared';
import { Can, PlatformApi } from '../../auth/decorators.js';
import { TenantLimitsService } from './tenant-limits.service.js';

@PlatformApi()
@Controller('api/platform/tenants')
export class TenantLimitsController {
  constructor(private readonly limits: TenantLimitsService) {}

  @Get(':id/limits')
  @Can('tenant', 'read')
  get(@Param('id', ParseIntPipe) id: number): Promise<TenantLimitsDto> {
    return this.limits.get(id);
  }

  @Put(':id/limits')
  @Can('subscription:override')
  put(@Param('id', ParseIntPipe) id: number, @Body() body: unknown): Promise<TenantLimitsDto> {
    return this.limits.put(id, body);
  }
}
