/**
 * Route kind separation (docs/PHASE7-PLAN.md §A.2; the matrix is core/tenancy/host.ts routeAnswers()):
 * @PlatformApi() handlers on the console (CONSOLE_HOST, or the platform host before the move), @SiteApi() on the
 * marketing host, @AnyHost() anywhere but the marketing host after the move (there only with @SiteSafe()), everything
 * else only on center hosts. A mismatch is a plain 404 (do not reveal the route exists).
 */
import { type CanActivate, type ExecutionContext, Injectable, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { routeAnswers, type RouteKind } from '../../core/tenancy/host.js';
import { maybeCtx } from '../../core/tenancy/tenant-context.js';
import { ROUTE_KIND, SITE_SAFE } from '../decorators.js';

@Injectable()
export class RouteKindGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'http') return true;
    const targets = [context.getHandler(), context.getClass()];
    const required = this.reflector.getAllAndOverride<RouteKind | undefined>(ROUTE_KIND, targets) ?? 'tenant';
    const siteSafe = this.reflector.getAllAndOverride<boolean | undefined>(SITE_SAFE, targets) === true;
    const c = maybeCtx();
    if (routeAnswers(required, siteSafe, c?.kind, c?.surface)) return true;
    throw new NotFoundException({ code: 'not_found' });
  }
}
