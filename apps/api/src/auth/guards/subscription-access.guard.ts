/**
 * «اشتراك المركز» gate (docs/SAAS-DESIGN.md §4.3; the matrix in auth/decorators.ts, the rules in
 * auth/subscription-access.ts). Global, after JwtAuthGuard and before PermissionsGuard (auth.module.ts), so a locked
 * center answers 402 before any 403. It looks only at AUTHENTICATED requests on CENTER hosts: the platform host,
 * public paths and @Public() routes (sign-in, refresh, logout, boot, /r and /s, the logo…) are never gated, and an
 * admin suspension already answered 423 in the tenancy middleware (gateTenant).
 *
 * The mode is `tenants.access` of the cached TenantRecord (the subscription service invalidates the cache when it
 * changes it). With `full` — every production center today — the guard returns at once: no behaviour changes.
 * A refusal is `402 {code: subscription_read_only | subscription_billing_only, message, details: {access}}`.
 */
import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { apiError } from '../../core/http/errors.js';
import { maybeCtx } from '../../core/tenancy/tenant-context.js';
import { ACCESS_TAG, IS_PUBLIC, type AccessTag } from '../decorators.js';
import { accessMessage, accessModeOf, accessRefusal } from '../subscription-access.js';

@Injectable()
export class SubscriptionAccessGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'http') return true;
    const c = maybeCtx();
    if (!c || c.kind !== 'tenant' || !c.tenant) return true;
    const mode = accessModeOf(c.tenant);
    if (mode === 'full') return true;
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;
    const user = c.user;
    if (!user) return true; // nothing authenticated to gate (JwtAuthGuard refuses a protected route before this)
    const tag = this.reflector.getAllAndOverride<AccessTag | undefined>(ACCESS_TAG, targets);
    const method = context.switchToHttp().getRequest<Request>().method;
    const refusal = accessRefusal(mode, tag, method, user.isOwner);
    if (!refusal) return true;
    throw apiError(402, refusal, accessMessage(refusal, user.isOwner), { access: mode });
  }
}
