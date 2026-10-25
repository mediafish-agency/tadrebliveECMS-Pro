/**
 * Platform console API (platform host only). Roles (platform-perms.ts): reading centers `tenant:read`; creating,
 * provisioning, suspending / activating and migrating them `tenant:provision` (a founding center also
 * `subscription:override`, a lead's conversion `lead:update`); custom domains `tenant-domain:<action>`.
 */
import { Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, ParseIntPipe, Post } from '@nestjs/common';
import { SAAS_FOUNDING_PLAN, type CreateTenantResponse, type ProvisionStatus, type TenantActivityDto } from '@ecms/shared';
import type { z } from 'zod';
import { Can, PlatformApi } from '../auth/decorators.js';
import { ZodPipe } from '../core/http/zod.pipe.js';
import { assertCan } from '../core/tenancy/tenant-context.js';
import { tenantActivityDto } from './activity/center-activity.js';
import { DomainsService, type DomainInfo } from './domains.service.js';
import { TenantsService, type TenantListItem } from './tenants.service.js';
import { AddDomainSchema, CreateTenantSchema, type CreateTenantInput } from './validation.js';

@PlatformApi()
@Controller('api/platform/tenants')
export class TenantsController {
  constructor(private readonly tenants: TenantsService, private readonly domains: DomainsService) {}

  @Get()
  @Can('tenant', 'read')
  list(): Promise<TenantListItem[]> {
    return this.tenants.list();
  }

  /**
   * Beyond tenant:provision: a founding center is a subscription override (`subscription:override`; support creates
   * standard trials only), and converting a lead writes it (`lead:update`). Both are checked before anything is created.
   */
  @Post()
  @Can('tenant:provision')
  create(@Body(new ZodPipe(CreateTenantSchema)) body: CreateTenantInput): Promise<CreateTenantResponse> {
    if (body.subscription?.planCode === SAAS_FOUNDING_PLAN) assertCan('subscription:override');
    if (body.leadId) assertCan('lead:update');
    return this.tenants.create(body);
  }

  @Get(':id/status')
  @Can('tenant', 'read')
  status(@Param('id', ParseIntPipe) id: number): Promise<ProvisionStatus> {
    return this.tenants.status(id);
  }

  @Post(':id/suspend')
  @HttpCode(200)
  @Can('tenant:provision')
  suspend(@Param('id', ParseIntPipe) id: number): Promise<ProvisionStatus> {
    return this.tenants.suspend(id);
  }

  @Post(':id/activate')
  @HttpCode(200)
  @Can('tenant:provision')
  activate(@Param('id', ParseIntPipe) id: number): Promise<ProvisionStatus> {
    return this.tenants.activate(id);
  }

  @Post(':id/retry')
  @HttpCode(200)
  @Can('tenant:provision')
  retry(@Param('id', ParseIntPipe) id: number): Promise<ProvisionStatus> {
    return this.tenants.retry(id);
  }

  @Post(':id/migrate')
  @HttpCode(200)
  @Can('tenant:provision')
  migrate(@Param('id', ParseIntPipe) id: number): Promise<ProvisionStatus> {
    return this.tenants.migrate(id);
  }

  /** The center's «النشاط» card (@ecms/shared sales.ts): its counts, first-* dates and activation, read hourly. */
  @Get(':id/activity')
  @Can('tenant', 'read')
  async activity(@Param('id', ParseIntPipe) id: number): Promise<TenantActivityDto> {
    const dto = await tenantActivityDto(id);
    if (!dto) throw new NotFoundException({ code: 'tenant_not_found' });
    return dto;
  }

  @Get(':id/domains')
  @Can('tenant-domain', 'read')
  listDomains(@Param('id', ParseIntPipe) id: number): Promise<DomainInfo[]> {
    return this.domains.list(id);
  }

  @Post(':id/domains')
  @Can('tenant-domain', 'create')
  addDomain(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(AddDomainSchema)) body: z.infer<typeof AddDomainSchema>): Promise<DomainInfo> {
    return this.domains.add(id, body.domain);
  }
}

@PlatformApi()
@Controller('api/platform/domains')
export class PlatformDomainsController {
  constructor(private readonly domains: DomainsService) {}

  @Post(':id/verify')
  @HttpCode(200)
  @Can('tenant-domain', 'update')
  verify(@Param('id', ParseIntPipe) id: number): Promise<DomainInfo> {
    return this.domains.verify(id);
  }

  @Delete(':id')
  @Can('tenant-domain', 'delete')
  async remove(@Param('id', ParseIntPipe) id: number): Promise<{ ok: true }> {
    await this.domains.remove(id);
    return { ok: true };
  }
}
