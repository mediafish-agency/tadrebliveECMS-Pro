import { Module, type OnModuleInit } from '@nestjs/common';
import { CommerceModule } from '../commerce/commerce.module.js';
import { registerDailyCenterHook } from '../modules/billing/monthly-billing.job.js';
import { PortalAuthModule } from './auth/portal-auth.module.js';
import { PortalDataModule } from './data/portal-data.module.js';
import { PortalPublicController } from './portal-public.controller.js';
import { purgePortalData } from './retention.js';

/** The daily center pass (monthly-billing.job.ts): the portal's retention (P1's retention.ts). */
const portalRetention = async (db: Parameters<typeof purgePortalData>[0]): Promise<void> => {
  await purgePortalData(db);
};

/**
 * «بوابة الطلاب وأولياء الأمور» (docs/SAAS-DESIGN.md §7; Phase 4, p4-0). The lead's frame: the gate
 * (PortalAuthGuard, global in AuthModule), the public config + manifest (PortalPublicController), the retention hook;
 * A6's PortalAuthModule (sign-in, sessions, login links) and A7's PortalDataModule (the access rule, the data, the
 * staff's settings / contacts / blocks). Registered in AppModule.
 */
@Module({
  imports: [CommerceModule, PortalAuthModule, PortalDataModule],
  controllers: [PortalPublicController],
})
export class PortalModule implements OnModuleInit {
  onModuleInit(): void {
    registerDailyCenterHook(portalRetention);
  }
}
