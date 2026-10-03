import { Module } from '@nestjs/common';
import { CenterDomainsController } from './center-domains.controller.js';
import { DomainsService } from './domains.service.js';
import { ProvisioningService } from './provisioning.service.js';
import { PlatformDomainsController, TenantsController } from './tenants.controller.js';
import { TenantsService } from './tenants.service.js';
import { TlsAskController } from './tls-ask.controller.js';

/** Platform console (centers, provisioning, domains), center-side custom domains and Caddy's TLS ask. */
@Module({
  controllers: [TenantsController, PlatformDomainsController, CenterDomainsController, TlsAskController],
  providers: [ProvisioningService, TenantsService, DomainsService],
  exports: [ProvisioningService, TenantsService, DomainsService],
})
export class PlatformModule {}
