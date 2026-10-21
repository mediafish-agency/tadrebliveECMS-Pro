import { Module } from '@nestjs/common';
import { CommerceModule } from '../../commerce/commerce.module.js';
import { OwnerPasswordResetController } from './password-reset.controller.js';
import { OwnerPasswordResetService } from './password-reset.service.js';

/**
 * «نسيت كلمة المرور؟» of a center owner (API.auth.passwordReset.*). Its own module because it needs CommerceModule's
 * OtpService (the mediafish OTP sender) and AuthModule must not import CommerceModule. Registered by AppModule.
 */
@Module({
  imports: [CommerceModule],
  controllers: [OwnerPasswordResetController],
  providers: [OwnerPasswordResetService],
})
export class OwnerPasswordResetModule {}
