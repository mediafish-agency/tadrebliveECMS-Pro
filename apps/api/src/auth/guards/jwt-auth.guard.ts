/**
 * Bearer access token → ctx().user. Skips @Public() routes. Checks the audience against the resolved
 * host and the token_version against the (60 s cached) principal, so a password change or deactivation
 * cuts access within a minute (immediately in-process via invalidateUserCache).
 */
import { type CanActivate, type ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { ctx, type AuthUser } from '../../core/tenancy/tenant-context.js';
import { accountsFor, type AccountRepo } from '../accounts.js';
import { IS_PUBLIC } from '../decorators.js';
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
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [context.getHandler(), context.getClass()])) return true;
    const token = bearerToken(context.switchToHttp().getRequest<Request>());
    if (!token) throw new UnauthorizedException({ code: 'unauthenticated' });
    const c = ctx();
    const accounts = accountsFor(c);
    const claims = await this.tokens.verifyAccess(token, accounts.audience);
    const user = await cachedAuthUser(accounts, claims.userId);
    if (!user) throw new UnauthorizedException({ code: 'unauthenticated' });
    if (user.tokenVersion !== claims.tokenVersion) throw new UnauthorizedException({ code: 'token_revoked' });
    c.user = user;
    return true;
  }
}
