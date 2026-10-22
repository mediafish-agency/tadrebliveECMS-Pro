/**
 * Bearer access token → ctx().user. Skips @Public() routes and the portal's session routes (@PortalApi(): the
 * PortalAuthGuard verifies a PORTAL token there — a staff token never opens them, and a portal token, audience
 * `p:<tenantId>` / `m:p:<tenantId>`, never passes here: verifyAccess wants `t:<tenantId>` / `m:t:<tenantId>` /
 * `platform`). Checks the audience against the resolved host and the token_version against the (60 s cached) principal,
 * so a password change or deactivation cuts access within a minute (immediately in-process via invalidateUserCache).
 *
 * Phase 8 (P8-A1, docs/PHASE8-APPS-PLAN.md §2.2): a center host also takes the «ECMS Pro» app's staff tokens (audience
 * `m:t:<tenantId>`, claims `fam` + `dev`). For those, ONE indexed query (auth/mobile/staff-devices.ts liveStaffDevice)
 * checks the device — the family's, the user's, the claimed public id, not revoked, before its absolute cap — and that
 * its family still has a live refresh row, and the platform setting `apps.mobile` must still list the center (cached
 * 60 s): any miss is 401 `token_revoked`, so a revoked device is cut off at once, not after 15 minutes — and so is a
 * kiosk tablet whose account is no longer kiosk-only (P8-Q: a role edit widened it after the pairing). Then
 * ctx().device = the device, and ctx().app = the request's app headers when they parse. `t:` tokens behave exactly as
 * before (no query, no new header read).
 */
import { type CanActivate, type ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { isKioskOnly, mobileAudience } from '@ecms/shared';
import { ctx, type AuthUser } from '../../core/tenancy/tenant-context.js';
import { accountsFor, type AccountRepo } from '../accounts.js';
import { appsMobileListed } from '../apps-state.js';
import { IS_PUBLIC, PORTAL_GATE, type PortalGate } from '../decorators.js';
import { appRequestOf } from '../mobile/app-request.js';
import { liveStaffDevice } from '../mobile/staff-devices.js';
import { TokenService } from '../token.service.js';
import { getCachedUser, setCachedUser } from '../user-cache.js';

export function bearerToken(req: Request): string | null {
  const h = req.header('authorization');
  if (!h) return null;
  const m = /^Bearer\s+([A-Za-z0-9._~+/=-]+)$/i.exec(h.trim());
  return m?.[1] ?? null;
}

export async function cachedAuthUser(accounts: AccountRepo, userId: number): Promise<AuthUser | null> {
  const hit = getCachedUser(accounts.cacheScope, userId);
  if (hit) return hit;
  const user = await accounts.loadAuthUser(userId);
  if (user) setCachedUser(accounts.cacheScope, user);
  return user;
}

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly tokens: TokenService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;
    if (this.reflector.getAllAndOverride<PortalGate | undefined>(PORTAL_GATE, targets) === 'session') return true;
    const c = ctx();
    // Phase 7 (§A.2): the marketing host after the console moved never authenticates anyone — whatever a request
    // carries, no platform session exists on that origin (route-kind already 404s every non-public route there)
    if (c.kind === 'platform' && c.surface === 'site') throw new UnauthorizedException({ code: 'unauthenticated' });
    const req = context.switchToHttp().getRequest<Request>();
    const token = bearerToken(req);
    if (!token) throw new UnauthorizedException({ code: 'unauthenticated' });
    const accounts = accountsFor(c);
    const appAudience = accounts.kind === 'tenant' && c.tenant ? mobileAudience('staff', c.tenant.id) : null;
    const claims = await this.tokens.verifyAccess(token, appAudience ? [accounts.audience, appAudience] : accounts.audience);
    const user = await cachedAuthUser(accounts, claims.userId);
    if (!user) throw new UnauthorizedException({ code: 'unauthenticated' });
    if (user.tokenVersion !== claims.tokenVersion) throw new UnauthorizedException({ code: 'token_revoked' });
    if (appAudience && claims.aud === appAudience) {
      // the app's device, its family and the center's listing — live, on every call
      if (!(await appsMobileListed(c.tenant!.id))) throw new UnauthorizedException({ code: 'token_revoked' });
      const device = await liveStaffDevice(c.tx ?? c.db!, user.id, claims.fam!, claims.dev!);
      if (!device) throw new UnauthorizedException({ code: 'token_revoked' });
      // a kiosk tablet's account must still be kiosk-only (a role edit may have widened it since the pairing; P8-Q)
      if (device.mode === 'kiosk' && !isKioskOnly(user)) throw new UnauthorizedException({ code: 'token_revoked' });
      c.device = { kind: 'staff', id: device.id, publicId: device.publicId, mode: device.mode, familyId: device.familyId };
      c.app ??= appRequestOf(req) ?? undefined;
    }
    c.user = user;
    return true;
  }
}
