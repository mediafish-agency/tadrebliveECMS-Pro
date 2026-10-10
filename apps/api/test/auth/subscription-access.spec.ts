/**
 * «اشتراك المركز» gate, without a database (docs/SAAS-DESIGN.md §4.3):
 *  - the pure matrix (auth/subscription-access.ts): access mode × tag × method × owner;
 *  - SubscriptionAccessGuard over a fake ExecutionContext: a no-op while access is `full` (it does not even read the
 *    route's metadata), never on the platform host, a public route or an anonymous request; 402 bodies;
 *  - the job / public-page helpers.
 */
import '../core/test-env.js';
import 'reflect-metadata';
import { Controller, Get, HttpException, Logger, Post, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';
import { ACCESS_MODES, type AccessMode } from '@ecms/shared';
import { AllowReadOnly, BillingAccess, Public, ReadOnlySafe, type AccessTag } from '../../src/auth/decorators.js';
import { SubscriptionAccessGuard } from '../../src/auth/guards/subscription-access.guard.js';
import {
  accessMessage, accessModeOf, accessRefusal, isReadMethod, publicResultsClosed, skipsCenterJobs,
} from '../../src/auth/subscription-access.js';
import { runWithContext, type AuthUser, type ReqCtx } from '../../src/core/tenancy/tenant-context.js';
import { gateTenant } from '../../src/core/tenancy/tenant-gate.js';
import type { TenantRecord } from '../../src/db/types.js';

const TAGS: (AccessTag | undefined)[] = [undefined, 'read', 'read_only', 'billing'];
const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'];

describe('accessRefusal (the §4.3 matrix)', () => {
  it('full: everything passes', () => {
    for (const tag of TAGS) for (const m of METHODS) for (const owner of [true, false]) expect(accessRefusal('full', tag, m, owner)).toBeNull();
  });

  it('read_only: reads and every tagged route pass; an untagged write is 402 subscription_read_only (owner too)', () => {
    for (const owner of [true, false]) {
      for (const m of METHODS) {
        expect(accessRefusal('read_only', undefined, m, owner), m).toBe(isReadMethod(m) ? null : 'subscription_read_only');
        for (const tag of ['read', 'read_only', 'billing'] as const) expect(accessRefusal('read_only', tag, m, owner), `${m} ${tag}`).toBeNull();
      }
    }
  });

  it('billing_only: only @BillingAccess, and only for the owner; reads and the other tags are refused', () => {
    for (const m of METHODS) {
      expect(accessRefusal('billing_only', 'billing', m, true)).toBeNull();
      expect(accessRefusal('billing_only', 'billing', m, false)).toBe('subscription_billing_only');
      for (const tag of [undefined, 'read', 'read_only'] as const) {
        for (const owner of [true, false]) expect(accessRefusal('billing_only', tag, m, owner), `${m} ${tag}`).toBe('subscription_billing_only');
      }
    }
  });

  it('methods: GET / HEAD / OPTIONS read (any case)', () => {
    expect(['GET', 'head', 'OPTIONS'].every(isReadMethod)).toBe(true);
    expect(['POST', 'put', 'PATCH', 'DELETE'].some(isReadMethod)).toBe(false);
  });

  it('a missing or unknown access value counts as full (never restricts by accident)', () => {
    expect(accessModeOf(null)).toBe('full');
    expect(accessModeOf({} as TenantRecord)).toBe('full');
    expect(accessModeOf({ access: 'weird' } as unknown as TenantRecord)).toBe('full');
    for (const m of ACCESS_MODES) expect(accessModeOf({ access: m } as TenantRecord)).toBe(m);
  });

  it('an unknown access value that is SET is logged once per value (failing open never goes unnoticed)', () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      for (let i = 0; i < 3; i++) expect(accessModeOf({ access: 'suspended_v9' } as unknown as TenantRecord)).toBe('full');
      expect(accessModeOf({} as TenantRecord)).toBe('full');
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]![0]).toMatchObject({ msg: 'unknown access mode: served as full', access: 'suspended_v9' });
    } finally {
      warn.mockRestore();
    }
  });

  it('messages: Egyptian MSA; the non-owner is sent to the owner, the owner to the subscription page', () => {
    expect(accessMessage('subscription_billing_only', false).ar).toBe('انتهى اشتراك المركز. تواصل مع مالك المركز.');
    expect(accessMessage('subscription_billing_only', true).ar).toContain('جدّد الاشتراك');
    expect(accessMessage('subscription_read_only', true).ar).toContain('للقراءة فقط');
    expect(accessMessage('subscription_read_only', false)).toEqual(accessMessage('subscription_read_only', true));
  });

  it('jobs and /s/:token stop only in billing_only', () => {
    const t = (access: AccessMode) => ({ access }) as TenantRecord;
    expect(skipsCenterJobs(t('full'))).toBe(false);
    expect(skipsCenterJobs(t('read_only'))).toBe(false);
    expect(skipsCenterJobs(t('billing_only'))).toBe(true);
    expect(skipsCenterJobs(null)).toBe(false);
    expect(publicResultsClosed(t('billing_only'))).toBe(true);
    expect(publicResultsClosed(t('read_only'))).toBe(false);
  });

  it('an admin suspension stays 423 whatever the access mode (gateTenant, in the tenancy middleware before any guard)', () => {
    for (const access of ACCESS_MODES) {
      const t = (status: TenantRecord['status']) => ({ status, schemaVersion: 7, access }) as TenantRecord;
      expect(gateTenant(t('suspended'), 7), access).toMatchObject({ status: 423, code: 'tenant_suspended' });
      // an active center is served by the gate: the access mode is the guard's business only
      expect(gateTenant(t('active'), 7), access).toBeNull();
    }
  });
});

/* ------------------------------------------------------------------ the guard */

@Controller('api/x')
class Routes {
  @Get() list(): void {}
  @Post() create(): void {}
  @Post('search') @ReadOnlySafe() search(): void {}
  @Post('me') @AllowReadOnly() me(): void {}
  @Post('export') @BillingAccess() export(): void {}
  @Post('login') @Public() login(): void {}
}

@BillingAccess()
@Controller('api/pay')
class PayRoutes {
  @Get() view(): void {}
  @Post('search') @ReadOnlySafe() search(): void {}
}

const user = (isOwner: boolean): AuthUser => ({
  id: isOwner ? 1 : 2, name: 'u', kind: 'tenant', isOwner, roles: [], perms: new Set(), teacherId: null, tokenVersion: 0,
});

function exec(cls: object, name: string, method: string): ExecutionContext {
  const handler = (cls as { prototype: Record<string, unknown> }).prototype[name] as object;
  return {
    getType: () => 'http',
    getHandler: () => handler,
    getClass: () => cls,
    switchToHttp: () => ({ getRequest: () => ({ method }) }),
  } as unknown as ExecutionContext;
}

function ctxOf(o: { kind?: ReqCtx['kind']; access?: AccessMode | undefined; owner?: boolean | null }): ReqCtx {
  const tenant = o.kind === 'tenant' || o.kind === undefined ? ({ id: 1, slug: 't', ...(o.access ? { access: o.access } : {}) } as TenantRecord) : null;
  return {
    kind: o.kind ?? 'tenant', tenant, db: null, platformDb: null as never, lang: 'ar', host: 't.ecms.localhost',
    ...(o.owner === null ? {} : { user: user(o.owner ?? false) }),
  };
}

const reflector = new Reflector();
const guard = new SubscriptionAccessGuard(reflector);

/** 'ok', or the 402 code */
function run(c: ReqCtx, cls: object, name: string, method: string): string {
  try {
    runWithContext(c, () => guard.canActivate(exec(cls, name, method)));
    return 'ok';
  } catch (e) {
    expect(e).toBeInstanceOf(HttpException);
    const ex = e as HttpException;
    expect(ex.getStatus()).toBe(402);
    const body = ex.getResponse() as { code: string; message: { ar: string; en: string }; details: { access: string } };
    expect(body.details.access).toBe(c.tenant?.access);
    expect(body.message.ar.length).toBeGreaterThan(10);
    return body.code;
  }
}

describe('SubscriptionAccessGuard', () => {
  it('full is a no-op: every route passes and the route metadata is not even read', () => {
    const spy = vi.spyOn(reflector, 'getAllAndOverride');
    for (const access of ['full', undefined] as const) {
      for (const owner of [true, false]) {
        const c = ctxOf({ access, owner });
        for (const [name, m] of [['list', 'GET'], ['create', 'POST'], ['search', 'POST'], ['me', 'POST'], ['export', 'POST'], ['login', 'POST']] as const) {
          expect(run(c, Routes, name, m)).toBe('ok');
        }
      }
    }
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it('read_only: reads and tagged writes pass, an untagged write is 402 subscription_read_only', () => {
    for (const owner of [true, false]) {
      const c = ctxOf({ access: 'read_only', owner });
      expect(run(c, Routes, 'list', 'GET')).toBe('ok');
      expect(run(c, Routes, 'search', 'POST')).toBe('ok');
      expect(run(c, Routes, 'me', 'POST')).toBe('ok');
      expect(run(c, Routes, 'export', 'POST')).toBe('ok');
      expect(run(c, Routes, 'create', 'POST')).toBe('subscription_read_only');
    }
  });

  it('billing_only: the owner reaches @BillingAccess (handler or controller tag) only; anyone else gets 402 everywhere', () => {
    const owner = ctxOf({ access: 'billing_only', owner: true });
    const member = ctxOf({ access: 'billing_only', owner: false });
    expect(run(owner, Routes, 'export', 'POST')).toBe('ok');
    expect(run(owner, PayRoutes, 'view', 'GET')).toBe('ok');
    // a handler tag overrides the controller's
    expect(run(owner, PayRoutes, 'search', 'POST')).toBe('subscription_billing_only');
    for (const [name, m] of [['list', 'GET'], ['create', 'POST'], ['search', 'POST'], ['me', 'POST']] as const) {
      expect(run(owner, Routes, name, m), name).toBe('subscription_billing_only');
    }
    for (const [cls, name, m] of [[Routes, 'export', 'POST'], [PayRoutes, 'view', 'GET'], [Routes, 'list', 'GET']] as const) {
      expect(run(member, cls, name, m), name).toBe('subscription_billing_only');
    }
  });

  it('never gates a @Public route, an anonymous request, the platform host or a public path', () => {
    expect(run(ctxOf({ access: 'billing_only', owner: false }), Routes, 'login', 'POST')).toBe('ok');
    expect(run(ctxOf({ access: 'billing_only', owner: null }), Routes, 'create', 'POST')).toBe('ok');
    expect(run(ctxOf({ kind: 'platform', owner: false }), Routes, 'create', 'POST')).toBe('ok');
    expect(run(ctxOf({ kind: 'public', owner: null }), Routes, 'create', 'POST')).toBe('ok');
    // outside HTTP (none today) and outside a request context
    const notHttp = { ...exec(Routes, 'create', 'POST'), getType: () => 'rpc' } as unknown as ExecutionContext;
    expect(runWithContext(ctxOf({ access: 'billing_only' }), () => guard.canActivate(notHttp))).toBe(true);
    expect(guard.canActivate(exec(Routes, 'create', 'POST'))).toBe(true);
  });

  it('the owner of a locked center is told to renew; anyone else to contact the owner', () => {
    const msg = (owner: boolean): string => {
      try {
        runWithContext(ctxOf({ access: 'billing_only', owner }), () => guard.canActivate(exec(Routes, 'list', 'GET')));
      } catch (e) {
        return ((e as HttpException).getResponse() as { message: { ar: string } }).message.ar;
      }
      return '';
    };
    expect(msg(false)).toBe('انتهى اشتراك المركز. تواصل مع مالك المركز.');
    expect(msg(true)).toContain('جدّد الاشتراك');
  });
});
