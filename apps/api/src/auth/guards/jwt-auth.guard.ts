/**
 * Bearer access token → ctx().user. Skips @Public() routes and the portal's session routes (@PortalApi(): the
 * PortalAuthGuard verifies a PORTAL token there — a staff token never opens them, and a portal token, audience
 * `p:<tenantId>`, never passes here: verifyAccess wants `t:<tenantId>` / `platform`). Checks the audience against the
 * resolved host and the token_version against the (60 s cached) principal, so a password change or deactivation
 * cuts access within a minute (immediately in-process via invalidateUserCache).
 */
import { type CanActivate, type ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { ctx, type AuthUser } from '../../core/tenancy/tenant-context.js';
import { accountsFor, type AccountRepo } from '../accounts.js';
import { IS_PUBLIC, PORTAL_GATE, type PortalGate } from '../decorators.js';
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
    const token = bearerToken(context.switchToHttp().getRequest<Request>());
    if (!token) throw new UnauthorizedException({ code: 'unauthenticated' });
    const accounts = accountsFor(c);
    const claims = await this.tokens.verifyAccess(token, accounts.audience);
    const user = await cachedAuthUser(accounts, claims.userId);
    if (!user) throw new UnauthorizedException({ code: 'unauthenticated' });
    if (user.tokenVersion !== claims.tokenVersion) throw new UnauthorizedException({ code: 'token_revoked' });
    c.user = user;
    return true;
  }
}
