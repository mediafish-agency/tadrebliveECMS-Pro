import { Module } from '@nestjs/common';
import { TenantWipeModule } from '../../platform/wipe/wipe.module.js';
import { CommerceModule } from '../commerce.module.js';
import { CenterResetController } from './center-reset.controller.js';
import { CenterResetService } from './center-reset.service.js';

/**
 * «إعادة تهيئة بيانات المركز» of the center's owner (API.centerReset.*): its own module because it needs CommerceModule's
 * OtpService and the wipe engine (TenantWipeModule). Registered by AppModule.
 */
@Module({
  imports: [CommerceModule, TenantWipeModule],
  controllers: [CenterResetController],
  providers: [CenterResetService],
})
export class CenterResetModule {}
