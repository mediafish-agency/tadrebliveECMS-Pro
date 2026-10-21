/**
 * The «ECMS Pro» app's gate (Phase 8; global, registered in AuthModule right after the throttler and BEFORE
 * JwtAuthGuard). It acts only on routes carrying MOBILE_GATE (auth/decorators.ts @MobileApi) and leaves every other
 * route exactly as before. The steps, in order (auth/decorators.ts has the contract):
 *   1. (p8-0, the lead's) the platform setting `apps.mobile` lists the center — on a platform host (the marketing
 *      host's `/api/public/app/*`): lists ANY center — else 404 `mobile_disabled`. Read through auth/apps-state.ts
 *      (cached ≤ 60 s; fail-closed);
 *   2. (P8-A1) X-ECMS-Client parses (parseMobileClient), else 400 `mobile_client_required`; then ctx().app =
 *      {client, deviceHash} (sha256 of a DEVICE_ID_RE X-ECMS-Device, else null);
 *   3. (P8-A1) Origin absent or in MOBILE_APP_ORIGINS (+ MOBILE_DEV_ORIGINS outside production), else 403 `bad_origin`;
 *   4. (P8-A1) `versionGate` routes: the version not below `app_release.<platform>.min`, else 426 `app_update_required`.
 */
import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { MOBILE_ERRORS } from '@ecms/shared';
import { tableError } from '../../core/http/errors.js';
import { ctx } from '../../core/tenancy/tenant-context.js';
import { appsAnyListed, appsMobileListed } from '../apps-state.js';
import { MOBILE_GATE, type MobileGateOptions } from '../decorators.js';

@Injectable()
export class MobileGateGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const opts = this.reflector.getAllAndOverride<Required<MobileGateOptions> | undefined>(MOBILE_GATE, [context.getHandler(), context.getClass()]);
    if (!opts) return true;
    const c = ctx();
    // step 1: the app exists for this center (a platform host: for any center)
    const open = c.kind === 'tenant' && c.tenant ? await appsMobileListed(c.tenant.id) : await appsAnyListed();
    if (!open) throw tableError(MOBILE_ERRORS, 'mobile_disabled');
    // steps 2–4: P8-A1 (the client header and ctx().app, the Origin, the version gate on opts.versionGate routes)
    return true;
  }
}
