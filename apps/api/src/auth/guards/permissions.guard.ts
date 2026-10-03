/** @Can('payment', 'collect') → 403 'forbidden' unless the current user holds the permission (owner / '*' always). */
import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { assertCan } from '../../core/tenancy/tenant-context.js';
import { PERMISSION } from '../decorators.js';

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const permission = this.reflector.getAllAndOverride<string | undefined>(PERMISSION, [context.getHandler(), context.getClass()]);
    if (permission) assertCan(permission);
    return true;
  }
}
