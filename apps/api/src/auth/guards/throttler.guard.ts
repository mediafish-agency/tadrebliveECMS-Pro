/**
 * Rate limits keyed by host + client address (global 300/min; login 10/min and refresh 120/min via @Throttle). The
 * address is limitAddress()'s (O2, p9-fix): an IPv4 address as it is, an IPv6 one by its /64 — a client rotating its
 * addresses inside its /64 is one client for every in-memory first line too (the portal's code sign-in 20/min and PIN
 * change 10/min among them), as for the limits counted in the database (portal/auth/limits.ts).
 *
 * Phase 8 (P8-A1, docs/PHASE8-APPS-PLAN.md §2.11): an «ECMS Pro» app request — a valid X-ECMS-Client AND a valid
 * X-ECMS-Device, on a center the platform setting `apps.mobile` lists (on the platform host: while it lists any) — is
 * counted per host + address + DEVICE (the default throttler: 300/min, a route's own @Throttle as before), and the named
 * throttler `ip` adds a ceiling per host + address (1,200/min; a route with its own default limit keeps that limit as
 * the address's ceiling, unless it names an `ip` limit itself — the app's login 40, refresh 600): the device id is the
 * client's choice, so rotating it buys at most the address's ceiling. Anything else — every web request, an app request
 * without a device, any request while the app is OFF — is counted exactly as before and never meets the `ip` throttler
 * (no new header). The tracker also sets ctx().app (the per-device limits read it).
 */
import { type ExecutionContext, Injectable } from '@nestjs/common';
import { ThrottlerGuard, type ThrottlerOptions } from '@nestjs/throttler';
import { MOBILE_LIMITS } from '@ecms/shared';
import { limitAddress } from '../../commerce/common/keys.js';
import { normalizeHost } from '../../core/tenancy/host.js';
import { maybeCtx } from '../../core/tenancy/tenant-context.js';
import { appsAnyListed, appsMobileListed } from '../apps-state.js';
import { appRequestOf } from '../mobile/app-request.js';

/** The request's device hash for the throttler (set by canActivate before any tracker runs); absent = not counted per device. */
const APP_DEVICE = Symbol('ecms.throttle.appDevice');
type Req = Record<string | symbol, unknown>;

const hostAddress = (req: Req): string => {
  const host = normalizeHost(typeof req['hostname'] === 'string' ? req['hostname'] : '') ?? '-';
  const ip = (typeof req['ip'] === 'string' ? limitAddress(req['ip']) : null) ?? '-';
  return `${host}|${ip}`;
};
const appDeviceOf = (req: Req): string | null => (typeof req[APP_DEVICE] === 'string' ? req[APP_DEVICE] : null);

/* the throttler package's metadata keys (not exported by its index) */
const LIMIT = 'THROTTLER:LIMIT';
const TTL = 'THROTTLER:TTL';
const SKIP = 'THROTTLER:SKIP';
const routeMeta = (context: ExecutionContext, key: string): unknown =>
  Reflect.getMetadata(key, context.getHandler()) ?? Reflect.getMetadata(key, context.getClass());

/**
 * The named throttler `ip` (auth.module.ts): only app requests counted per device; per host + address; its ceiling is
 * MOBILE_LIMITS.throttle.perIpPerMin unless the route has its own default limit (then that limit, so app headers never
 * raise a web route's per-address limit); a route that skips the default throttler skips it too.
 */
export const IP_THROTTLER: ThrottlerOptions = {
  name: 'ip',
  ttl: (context) => Number(routeMeta(context, `${TTL}default`) ?? 60_000),
  limit: (context) => Number(routeMeta(context, `${LIMIT}default`) ?? MOBILE_LIMITS.throttle.perIpPerMin),
  skipIf: (context) => context.getType() !== 'http' || !appDeviceOf(context.switchToHttp().getRequest<Req>()) || routeMeta(context, `${SKIP}default`) === true,
  getTracker: (req) => hostAddress(req as Req),
};

@Injectable()
export class EcmsThrottlerGuard extends ThrottlerGuard {
  override async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() === 'http') await this.markAppRequest(context.switchToHttp().getRequest<Req & { header(n: string): string | undefined }>());
    return super.canActivate(context);
  }

  protected override async getTracker(req: Record<string, unknown>): Promise<string> {
    const device = appDeviceOf(req as Req);
    return device ? `${hostAddress(req as Req)}|${device}` : hostAddress(req as Req);
  }

  /** An app request on a listed center: ctx().app, and the device hash the trackers read. Nothing while the app is OFF. */
  private async markAppRequest(req: Req & { header(n: string): string | undefined }): Promise<void> {
    if (APP_DEVICE in req) return;
    req[APP_DEVICE] = null;
    const app = appRequestOf(req);
    if (!app) return;
    const c = maybeCtx();
    if (!c) return;
    const listed = c.kind === 'tenant' && c.tenant ? await appsMobileListed(c.tenant.id) : c.kind === 'platform' ? await appsAnyListed() : false;
    if (!listed) return;
    c.app = app;
    req[APP_DEVICE] = app.deviceHash;
  }
}
