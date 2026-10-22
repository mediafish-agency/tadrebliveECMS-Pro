import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { ThrottlerModule } from '@nestjs/throttler';
import { env } from '../config/env.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { BootController } from './boot.controller.js';
import { JwtAuthGuard } from './guards/jwt-auth.guard.js';
import { MobileGateGuard } from './guards/mobile-gate.guard.js';
import { PermissionsGuard } from './guards/permissions.guard.js';
import { RouteKindGuard } from './guards/route-kind.guard.js';
import { SubscriptionAccessGuard } from './guards/subscription-access.guard.js';
import { EcmsThrottlerGuard, IP_THROTTLER } from './guards/throttler.guard.js';
import { TokenService } from './token.service.js';
import { StaffTotpController, TotpController } from './totp.controller.js';
import { TotpService } from './totp.service.js';
import { PortalAuthGuard } from '../portal/portal-auth.guard.js';
import { PortalTokens } from '../portal/portal-token.js';
import { WaGateGuard } from '../whatsapp/wa-gate.guard.js';
import { LearningGateGuard } from '../learning/learning-gate.guard.js';
import { WorkerAuthGuard } from '../learning/worker-auth.guard.js';

/**
 * Auth + RBAC. Global guards run in this order:
 *   RouteKindGuard (404 on the wrong host kind) → throttler (host+ip; an app request on a listed center per device too,
 *   with the named `ip` throttler's per-address ceiling — P8-A1) → MobileGateGuard (the «ECMS Pro» app, Phase 8:
 *   only routes with MOBILE_GATE — 404 mobile_disabled unless the platform setting `apps` lists the center; then the
 *   client header, Origin and version steps, P8-A1's; auth/guards/mobile-gate.guard.ts) → JwtAuthGuard (skips @Public
 *   and @PortalApi; an app token `m:t:` checks its device and family live — P8-A1) →
 *   PortalAuthGuard (the portal's gate, Phase 4: only routes with PORTAL_GATE; portal/portal-auth.guard.ts) →
 *   WaGateGuard (WhatsApp Business / the inbox, Phase 5: only routes with WA_GATE; whatsapp/wa-gate.guard.ts) →
 *   LearningGateGuard («التعلّم», Phase 9: only routes with LEARNING_GATE; learning/learning-gate.guard.ts) →
 *   WorkerAuthGuard (the transcoding worker, Phase 9 P2: only routes with WORKER_GATE; inert in P1) →
 *   SubscriptionAccessGuard (402 by the center's access mode, Phase 2) → PermissionsGuard (@Can).
 * PortalTokens (the portal's access tokens, audience `p:<tenantId>`) is exported for A6's sign-in.
 */
@Module({
  imports: [
    JwtModule.registerAsync({ useFactory: () => ({ secret: env().JWT_SECRET, signOptions: { algorithm: 'HS256' }, verifyOptions: { algorithms: ['HS256'] } }) }),
    // `ip` (Phase 8, P8-A1): the per-address ceiling of the app requests counted per device (throttler.guard.ts)
    ThrottlerModule.forRoot({ throttlers: [{ name: 'default', ttl: 60_000, limit: 300 }, IP_THROTTLER] }),
  ],
  controllers: [AuthController, BootController, TotpController, StaffTotpController],
  providers: [
    TokenService,
    AuthService,
    TotpService,
    PortalTokens,
    { provide: APP_GUARD, useClass: RouteKindGuard },
    { provide: APP_GUARD, useClass: EcmsThrottlerGuard },
    { provide: APP_GUARD, useClass: MobileGateGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: PortalAuthGuard },
    { provide: APP_GUARD, useClass: WaGateGuard },
    { provide: APP_GUARD, useClass: LearningGateGuard },
    { provide: APP_GUARD, useClass: WorkerAuthGuard },
    { provide: APP_GUARD, useClass: SubscriptionAccessGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
  ],
  exports: [TokenService, AuthService, PortalTokens],
})
export class AuthModule {}
