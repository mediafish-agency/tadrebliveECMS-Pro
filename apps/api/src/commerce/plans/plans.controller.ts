/** GET API.saas.plans: the public plans of /pricing, the signup summary card and the JSON-LD offers (platform host). */
import { Controller, Get, Header } from '@nestjs/common';
import type { SaasPlansResponse } from '@ecms/shared';
import { Public, SiteApi } from '../../auth/decorators.js';
import { PlansService } from './plans.service.js';

// Phase 7 (§A.2): the marketing host only (never the console's)
@SiteApi()
@Controller('api/public/saas-plans')
export class PublicPlansController {
  constructor(private readonly plans: PlansService) {}

  @Public()
  @Get()
  @Header('Cache-Control', 'public, max-age=60')
  list(): Promise<SaasPlansResponse> {
    return this.plans.publicPlans();
  }
}
