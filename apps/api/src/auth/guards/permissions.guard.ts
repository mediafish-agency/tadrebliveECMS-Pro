/**
 * @Can('payment', 'collect') → 403 'forbidden' unless the current user holds the permission (owner / '*' always);
 * @CanAny('a', 'b') (stored `a|b`) → any one of them. A global guard: it runs before the route's interceptors (an upload's
 * body is never buffered for a user who may not send it).
 */
import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { assertCan, can } from '../../core/tenancy/tenant-context.js';
import { PERMISSION } from '../decorators.js';

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const permission = this.reflector.getAllAndOverride<string | undefined>(PERMISSION, [context.getHandler(), context.getClass()]);
    if (permission) {
      const any = permission.split('|');
      if (any.length === 1) assertCan(permission);
      else if (!any.some((p) => can(p))) assertCan(permission);
    }
    return true;
  }
}
