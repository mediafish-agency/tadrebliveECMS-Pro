import { Module } from '@nestjs/common';
import { CommerceModule } from '../../commerce/commerce.module.js';
import { PORTAL_ACCESS_RESOLVER } from '../contracts.js';
import { PortalAccessService } from './access.service.js';
import { PortalAdminController } from './portal-admin.controller.js';
import { PortalDataController } from './portal-data.controller.js';

/**
 * A7 «portal data» (apps/api/src/portal/data/**): the authorization rule (PORTAL_ACCESS_RESOLVER, exported for the
 * guard and A6), the guardians' data DTOs, the access log, and the staff's settings / contacts / blocks / student panel.
 * Registered by PortalModule (p4-0). CommerceModule: OtpService (the settings' and the panel's `otpAvailable`).
 */
@Module({
  imports: [CommerceModule],
  controllers: [PortalDataController, PortalAdminController],
  providers: [{ provide: PORTAL_ACCESS_RESOLVER, useClass: PortalAccessService }],
  exports: [PORTAL_ACCESS_RESOLVER],
})
export class PortalDataModule {}
