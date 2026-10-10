import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { ThrottlerModule } from '@nestjs/throttler';
import { env } from '../config/env.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { BootController } from './boot.controller.js';
import { JwtAuthGuard } from './guards/jwt-auth.guard.js';
import { PermissionsGuard } from './guards/permissions.guard.js';
import { RouteKindGuard } from './guards/route-kind.guard.js';
import { SubscriptionAccessGuard } from './guards/subscription-access.guard.js';
import { EcmsThrottlerGuard } from './guards/throttler.guard.js';
import { TokenService } from './token.service.js';
import { StaffTotpController, TotpController } from './totp.controller.js';
import { TotpService } from './totp.service.js';

/**
 * Auth + RBAC. Global guards run in this order:
 *   RouteKindGuard (404 on the wrong host kind) → throttler (host+ip) → JwtAuthGuard (skips @Public) →
 *   SubscriptionAccessGuard (402 by the center's access mode, Phase 2) → PermissionsGuard (@Can).
 */
@Module({
  imports: [
    JwtModule.registerAsync({ useFactory: () => ({ secret: env().JWT_SECRET, signOptions: { algorithm: 'HS256' }, verifyOptions: { algorithms: ['HS256'] } }) }),
    ThrottlerModule.forRoot({ throttlers: [{ name: 'default', ttl: 60_000, limit: 300 }] }),
  ],
  controllers: [AuthController, BootController, TotpController, StaffTotpController],
  providers: [
    TokenService,
    AuthService,
    TotpService,
    { provide: APP_GUARD, useClass: RouteKindGuard },
    { provide: APP_GUARD, useClass: EcmsThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: SubscriptionAccessGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
  ],
  exports: [TokenService, AuthService],
})
export class AuthModule {}
