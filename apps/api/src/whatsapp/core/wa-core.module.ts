import { Module, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { OTP_CENTER_ROUTE, type OtpCenterRoute } from '../../commerce/otp/otp-center-route.js';
import { WA_CREDENTIALS_SOURCE } from '../contracts.js';
import './wa-drain.js'; // registers the drain with wa-wake
import { byoCredentialsSource } from './wa-creds.js';
import { WaHookController } from './wa-hook.controller.js';
import { onWaConfigChanged } from './wa-listeners.js';
import { WaSettingsController } from './wa-settings.controller.js';
import { WaSweepJob } from './wa-sweep.job.js';
import { WaTemplatesController } from './wa-templates.controller.js';

/**
 * OWNER: M1 (Meta core) — `whatsapp/core/**`: the Graph client (WA_GRAPH_URL / WA_GRAPH_VERSION; `Authorization` stripped
 * from every error), the settings (test-then-seal, the route), the webhook (verifier, raw-event store, processor), the
 * outbox worker + wake + 30 s sweep (≤ 2 centers at once; the lms-worker pattern), templates submit / sync, media in /
 * out, pause / probe, the four notifications; `cli/wa-*`. Registered by WhatsAppModule (wa-0).
 *
 * Provides WA_CREDENTIALS_SOURCE (`byo`: wa_settings + wa_routes). Every configuration change (settings, templates, a
 * pause) drops M2's OTP route readiness: OTP_CENTER_ROUTE.invalidate(tenantId), found lazily (`strict: false`; none
 * registered = nothing to drop). The exported API of the other work packages is ./index.ts.
 */
@Module({
  controllers: [WaHookController, WaSettingsController, WaTemplatesController],
  providers: [WaSweepJob, { provide: WA_CREDENTIALS_SOURCE, useValue: byoCredentialsSource }],
  exports: [WA_CREDENTIALS_SOURCE],
})
export class WaCoreModule implements OnModuleInit, OnModuleDestroy {
  private off: (() => void) | null = null;
  private otp: OtpCenterRoute | null | undefined;

  constructor(private readonly moduleRef: ModuleRef) {}

  private otpRoute(): OtpCenterRoute | null {
    if (this.otp === undefined || this.otp === null) {
      try {
        this.otp = this.moduleRef.get<OtpCenterRoute>(OTP_CENTER_ROUTE, { strict: false }) ?? null;
      } catch {
        this.otp = null;
      }
    }
    return this.otp;
  }

  onModuleInit(): void {
    this.off = onWaConfigChanged((tenantId) => this.otpRoute()?.invalidate(tenantId));
  }

  onModuleDestroy(): void {
    this.off?.();
    this.off = null;
  }
}
