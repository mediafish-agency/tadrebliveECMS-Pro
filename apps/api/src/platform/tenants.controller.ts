/** Platform console API (platform host only, platform admins). */
import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Post } from '@nestjs/common';
import type { CreateTenantResponse, ProvisionStatus, TenantDomainInfo } from '@ecms/shared';
import type { z } from 'zod';
import { PlatformApi } from '../auth/decorators.js';
import { ZodPipe } from '../core/http/zod.pipe.js';
import { DomainsService } from './domains.service.js';
import { TenantsService, type TenantListItem } from './tenants.service.js';
import { AddDomainSchema, CreateTenantSchema, type CreateTenantInput } from './validation.js';

@PlatformApi()
@Controller('api/platform/tenants')
export class TenantsController {
  constructor(private readonly tenants: TenantsService, private readonly domains: DomainsService) {}

  @Get()
  list(): Promise<TenantListItem[]> {
    return this.tenants.list();
  }

  @Post()
  create(@Body(new ZodPipe(CreateTenantSchema)) body: CreateTenantInput): Promise<CreateTenantResponse> {
    return this.tenants.create(body);
  }

  @Get(':id/status')
  status(@Param('id', ParseIntPipe) id: number): Promise<ProvisionStatus> {
    return this.tenants.status(id);
  }

  @Post(':id/suspend')
  @HttpCode(200)
  suspend(@Param('id', ParseIntPipe) id: number): Promise<ProvisionStatus> {
    return this.tenants.suspend(id);
  }

  @Post(':id/activate')
  @HttpCode(200)
  activate(@Param('id', ParseIntPipe) id: number): Promise<ProvisionStatus> {
    return this.tenants.activate(id);
  }

  @Post(':id/retry')
  @HttpCode(200)
  retry(@Param('id', ParseIntPipe) id: number): Promise<ProvisionStatus> {
    return this.tenants.retry(id);
  }

  @Post(':id/migrate')
  @HttpCode(200)
  migrate(@Param('id', ParseIntPipe) id: number): Promise<ProvisionStatus> {
    return this.tenants.migrate(id);
  }

  @Get(':id/domains')
  listDomains(@Param('id', ParseIntPipe) id: number): Promise<TenantDomainInfo[]> {
    return this.domains.list(id);
  }

  @Post(':id/domains')
  addDomain(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(AddDomainSchema)) body: z.infer<typeof AddDomainSchema>): Promise<TenantDomainInfo> {
    return this.domains.add(id, body.domain);
  }
}

@PlatformApi()
@Controller('api/platform/domains')
export class PlatformDomainsController {
  constructor(private readonly domains: DomainsService) {}

  @Post(':id/verify')
  @HttpCode(200)
  verify(@Param('id', ParseIntPipe) id: number): Promise<TenantDomainInfo> {
    return this.domains.verify(id);
  }

  @Delete(':id')
  async remove(@Param('id', ParseIntPipe) id: number): Promise<{ ok: true }> {
    await this.domains.remove(id);
    return { ok: true };
  }
}
