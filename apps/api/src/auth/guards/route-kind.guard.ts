/**
 * Route kind separation: @PlatformApi() handlers only on the platform host, @AnyHost() anywhere,
 * everything else only on center hosts. A mismatch is a plain 404 (do not reveal the route exists).
 */
import { type CanActivate, type ExecutionContext, Injectable, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { maybeCtx } from '../../core/tenancy/tenant-context.js';
import { ROUTE_KIND } from '../decorators.js';

@Injectable()
export class RouteKindGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'http') return true;
    const required = this.reflector.getAllAndOverride<'platform' | 'any' | undefined>(ROUTE_KIND, [context.getHandler(), context.getClass()]) ?? 'tenant';
    if (required === 'any') return true;
    if (maybeCtx()?.kind === required) return true;
    throw new NotFoundException({ code: 'not_found' });
  }
}
