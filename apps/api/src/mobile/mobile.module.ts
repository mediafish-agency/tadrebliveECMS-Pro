/**
 * «ECMS Pro» app (Phase 8, p8-0 — the lead's; docs/CONTRACTS.md «Phase 8 — step 0»). The frame AppModule imports: one
 * EMPTY module per API work package, created at step 0 so no work package edits app.module.ts. Each module file's header
 * is its contract; a work package fills its own module (controllers, providers, imports) and nothing else here.
 * The global MobileGateGuard is AuthModule's (auth/guards/mobile-gate.guard.ts); the setting reader is auth/apps-state.ts.
 */
import { Module } from '@nestjs/common';
import { AuthMobileModule } from '../auth/mobile/auth-mobile.module.js';
import { PushModule } from '../modules/push/push.module.js';
import { AppPublicModule } from '../platform/app-public/app-public.module.js';
import { PortalMobileModule } from '../portal/auth/mobile/portal-mobile.module.js';

@Module({ imports: [AuthMobileModule, PortalMobileModule, PushModule, AppPublicModule] })
export class MobileModule {}
