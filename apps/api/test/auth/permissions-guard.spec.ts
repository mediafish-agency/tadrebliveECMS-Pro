/**
 * The global PermissionsGuard (auth/guards/permissions.guard.ts): @Can = that permission, @CanAny = any one of them — and
 * the ACC-2 attachment upload carries @CanAny('expense:create', 'vendor-bill:create'), so a user with neither is refused
 * by the guard, before the route's FileInterceptor buffers the body (review fix 3; the HTTP proof: a 4 MB upload of a
 * user with neither is 403, not 413 — access-http.int.spec.ts).
 */
import '../core/test-env.js';
import 'reflect-metadata';
import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { describe, expect, it } from 'vitest';
import { PERMISSION } from '../../src/auth/decorators.js';
import { PermissionsGuard } from '../../src/auth/guards/permissions.guard.js';
import { runWithContext, type AuthUser, type ReqCtx } from '../../src/core/tenancy/tenant-context.js';
import type { TenantRecord } from '../../src/db/types.js';
import { AccountingController } from '../../src/accounting/accounting.controller.js';

const user = (perms: string[]): AuthUser => ({ id: 7, name: 'u', kind: 'tenant', isOwner: false, roles: ['custom'], perms: new Set(perms), teacherId: null, tokenVersion: 0 });
const ctxOf = (handler: () => void): ExecutionContext => ({ getHandler: () => handler, getClass: () => AccountingController } as unknown as ExecutionContext);

function check(perms: string[], handler: () => void): boolean | string {
  const c = { kind: 'tenant', tenant: { id: 1, slug: 't' } as TenantRecord, db: null, user: user(perms), lang: 'ar', host: 't.ecms.localhost' } as unknown as ReqCtx;
  return runWithContext(c, () => {
    try {
      return new PermissionsGuard(new Reflector()).canActivate(ctxOf(handler));
    } catch (e) {
      return e instanceof ForbiddenException ? 'forbidden' : String(e);
    }
  });
}

describe('PermissionsGuard: @Can and @CanAny', () => {
  const attach = AccountingController.prototype.attach as unknown as () => void;

  it('the attachment upload is @CanAny(expense:create, vendor-bill:create) — a permission on the route, the guard\'s', () => {
    expect(Reflect.getMetadata(PERMISSION, attach)).toBe('expense:create|vendor-bill:create');
  });

  it('any one of the permissions passes; neither is 403 before the handler (and its interceptors) run', () => {
    expect(check(['expense:create'], attach)).toBe(true);
    expect(check(['vendor-bill:create'], attach)).toBe(true);
    expect(check(['expense:read', 'vendor-bill:read'], attach)).toBe('forbidden');
    expect(check([], attach)).toBe('forbidden');
  });

  it('a single @Can is unchanged', () => {
    const approve = AccountingController.prototype.approve as unknown as () => void;
    expect(Reflect.getMetadata(PERMISSION, approve)).toBe('expense:approve');
    expect(check(['expense:approve'], approve)).toBe(true);
    expect(check(['expense:create'], approve)).toBe('forbidden');
  });
});
