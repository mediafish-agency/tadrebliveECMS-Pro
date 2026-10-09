import '@angular/compiler'; // JIT for the partially compiled Angular packages (no TestBed in these node tests)
import { describe, expect, it } from 'vitest';
import { Injector, runInInjectionContext, signal } from '@angular/core';
import { Router, type ActivatedRouteSnapshot, type RouterStateSnapshot } from '@angular/router';
import { platformPermsFor, type PermUser, type PlatformRole } from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';
import { ADMIN_ROUTES } from './admin.routes';
import { CONTENT_HOME, PLATFORM_HOME } from '../../core/auth/landing';
import { PlatformAccess, requirePlatformPerm } from './platform-access';

function as(user: (Partial<PermUser> & { id?: number }) | null) {
  const auth = { user: signal(user as PermUser | null) };
  const router = { createUrlTree: (cmds: unknown[]) => ({ redirect: cmds }), parseUrl: (url: string) => ({ redirect: url }) };
  const injector = Injector.create({
    providers: [{ provide: AuthService, useValue: auth }, { provide: Router, useValue: router }, { provide: PlatformAccess, useClass: PlatformAccess }],
  });
  const access = runInInjectionContext(injector, () => new PlatformAccess());
  const open = (path: string) => {
    const route = ADMIN_ROUTES.find((r) => r.path === path)!;
    const guards = (route.canActivate ?? []) as ((r: ActivatedRouteSnapshot, s: RouterStateSnapshot) => unknown)[];
    return guards.every((g) => runInInjectionContext(injector, () => g({} as ActivatedRouteSnapshot, {} as RouterStateSnapshot)) === true);
  };
  return { access, open, injector };
}
const role = (r: PlatformRole) => ({ id: 5, roles: [r], perms: [...platformPermsFor(r)], isOwner: r === 'owner' });

describe('PlatformAccess and the console route guards', () => {
  it('the role a session names; owner for a legacy `*` session', () => {
    expect(as(role('sales')).access.role()).toBe('sales');
    expect(as({ id: 1, roles: [], perms: ['*'], isOwner: true }).access.role()).toBe('owner');
    expect(as(null).access.role()).toBeNull();
  });

  it('a page the role may not open sends it to its console home: the dashboard, the CMS\'s pages for the content role', () => {
    const refused = (r: PlatformRole) => {
      const { injector } = as(role(r));
      return runInInjectionContext(injector, () => requirePlatformPerm('staff:manage')({} as ActivatedRouteSnapshot, {} as RouterStateSnapshot));
    };
    expect(refused('sales')).toEqual({ redirect: PLATFORM_HOME });
    expect(refused('content')).toEqual({ redirect: CONTENT_HOME });
  });

  it('per role, like the menu', () => {
    const pages = ['dashboard', 'centers/new', 'subscriptions', 'plans', 'plans/new', 'leads', 'leads/board', 'signups', 'settings/:section', 'staff', 'audit', 'health'];
    const allowed = (r: PlatformRole) => pages.filter((p) => as(role(r)).open(p));
    expect(allowed('owner')).toEqual(pages);
    expect(allowed('sales')).toEqual(['dashboard', 'subscriptions', 'plans', 'leads', 'leads/board', 'signups']);
    expect(allowed('support')).toEqual(['dashboard', 'centers/new', 'subscriptions', 'plans', 'signups', 'health']);
    expect(allowed('accounting')).toEqual(['dashboard', 'subscriptions', 'plans', 'plans/new', 'settings/:section', 'audit', 'health']);
    expect(allowed('content')).toEqual(['dashboard', 'leads', 'leads/board']);
  });

  it('engine actions follow `<model>:<action>`: the content role reads leads but has no export (the board hides «تصدير CSV»)', () => {
    expect(as(role('content')).access.can('lead:read')).toBe(true);
    expect(as(role('content')).access.can('lead:export')).toBe(false);
    expect(as(role('content')).access.can('lead:update')).toBe(false);
    expect(as(role('sales')).access.can('lead:export')).toBe(true);
  });

  it('«مركز مؤسس» at creation is a subscription override: support creates centers but on a standard trial only', () => {
    const founds = (r: PlatformRole) => as(role(r)).access.can('tenant:provision') && as(role(r)).access.can('subscription:override');
    expect(founds('owner')).toBe(true);
    expect(founds('support')).toBe(false);
    expect(as(role('support')).access.can('tenant:provision')).toBe(true);
  });

  it('the team page needs staff:manage; platform-admin:read (assignee and actor names) does not open it', () => {
    const reader = { id: 5, roles: ['sales'], perms: [...platformPermsFor('sales'), 'platform-admin:read'], isOwner: false };
    expect(as(reader).open('staff')).toBe(false);
    expect(as({ id: 6, roles: [], perms: ['staff:manage'], isOwner: false }).open('staff')).toBe(true);
  });
});
