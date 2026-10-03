/** A center managing its own custom domains (center host, settings:center). */
import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Post } from '@nestjs/common';
import type { TenantDomainInfo } from '@ecms/shared';
import type { z } from 'zod';
import { Can } from '../auth/decorators.js';
import { ZodPipe } from '../core/http/zod.pipe.js';
import { currentTenant } from '../core/tenancy/tenant-context.js';
import { DomainsService } from './domains.service.js';
import { AddDomainSchema } from './validation.js';

@Can('settings:center')
@Controller('api/settings/domains')
export class CenterDomainsController {
  constructor(private readonly domains: DomainsService) {}

  @Get()
  list(): Promise<TenantDomainInfo[]> {
    return this.domains.list(currentTenant().id);
  }

  @Post()
  add(@Body(new ZodPipe(AddDomainSchema)) body: z.infer<typeof AddDomainSchema>): Promise<TenantDomainInfo> {
    return this.domains.add(currentTenant().id, body.domain);
  }

  @Post(':id/verify')
  @HttpCode(200)
  verify(@Param('id', ParseIntPipe) id: number): Promise<TenantDomainInfo> {
    return this.domains.verify(id, currentTenant().id);
  }

  @Delete(':id')
  async remove(@Param('id', ParseIntPipe) id: number): Promise<{ ok: true }> {
    await this.domains.remove(id, currentTenant().id);
    return { ok: true };
  }
}
