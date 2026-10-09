import { Module } from '@nestjs/common';
import { SubscriptionsService } from '../commerce/subscriptions/subscriptions.service.js';
import { CenterDomainsController } from './center-domains.controller.js';
import { systemDns } from './dns-check.js';
import { DNS_LOOKUP, DomainsService } from './domains.service.js';
import { ProvisioningService } from './provisioning.service.js';
import { StartupChecks } from './startup-checks.js';
import { PlatformDomainsController, TenantsController } from './tenants.controller.js';
import { TenantsService } from './tenants.service.js';
import { TlsAskController } from './tls-ask.controller.js';

/**
 * Platform console (centers, provisioning, domains), center-side custom domains, Caddy's TLS ask, and the boot-time
 * self-checks (reserved slugs, centers without a subscription).
 *
 * The subscription service (commerce/subscriptions, A1) is provided HERE because TenantsService.create() writes the
 * center's subscription in its own transaction; CommerceModule imports this module for both.
 */
@Module({
  controllers: [TenantsController, PlatformDomainsController, CenterDomainsController, TlsAskController],
  providers: [ProvisioningService, TenantsService, SubscriptionsService, DomainsService, StartupChecks, { provide: DNS_LOOKUP, useFactory: systemDns }],
  exports: [ProvisioningService, TenantsService, SubscriptionsService, DomainsService],
})
export class PlatformModule {}
