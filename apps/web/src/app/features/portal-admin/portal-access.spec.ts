/**
 * W7 (Phase 4) who sees which part of the portal's staff side:
 *  - the student page's «البوابة» panel: portal:access — the front desk «السكرتير», «مدير المركز», the owner — only while
 *    the portal is switched on; never a teacher-limited user (even one a custom role gave portal:access);
 *  - the «بوابة الطلاب وأولياء الأمور» settings section: portal:manage — never the front desk or a teacher;
 *  - the console's availability section: settings:platform, part of the (lazy) platform settings page — no @defer:
 *    its runtime would put ~7 kB of @angular/core into the initial bundle;
 *  - everything W7 adds is lazy: nothing outside the lazy pages imports features/portal-admin.
 */
import '@angular/compiler'; // JIT for the partially compiled Angular packages (no TestBed in these node tests)
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Injector, runInInjectionContext, signal } from '@angular/core';
import { describe, expect, it } from 'vitest';
import { SEEDED_ROLES, type PortalBootFlags, type SessionUser } from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';
import { AppContext } from '../../core/context/app-context';
import { FORM_EXTENSION_LIST } from '../form-extensions';
import { EXTRA_SETTINGS_SECTIONS } from '../settings/center/extra-sections';
import { availabilityLosses, sameIds } from './console-portal.model';

const HERE = dirname(fileURLToPath(import.meta.url));
const APP = resolve(HERE, '../..');

const perms = (role: string) => SEEDED_ROLES.find((r) => r.key === role)!.permissions;
const user = (roles: string[], extra: string[] = []): SessionUser =>
  ({ id: 1, name: roles.join('+'), login: 'x', kind: 'tenant', isOwner: roles.includes('owner'), roles, perms: [...roles.flatMap(perms), ...extra], teacherId: null } as unknown as SessionUser);

function env(portal: PortalBootFlags, u: SessionUser | null) {
  return Injector.create({ providers: [{ provide: AppContext, useValue: { portal: signal(portal) } }, { provide: AuthService, useValue: { user: signal(u) } }] });
}
const ON: PortalBootFlags = { available: true, enabled: true };

describe('the panel and the section, by role', () => {
  const panel = FORM_EXTENSION_LIST.find((e) => e.key === 'portal' && e.model === 'student')!;
  const section = EXTRA_SETTINGS_SECTIONS.find((s) => s.key === 'portal')!;
  const sees = (u: SessionUser | null, portal = ON) => runInInjectionContext(env(portal, u), () => panel.visible());

  it('the front desk (secretary) sees the panel but not the settings section', () => {
    const secretary = user(['secretary']);
    expect(sees(secretary)).toBe(true);
    expect(section.allowed(secretary)).toBe(false);
  });

  it('a teacher sees nothing — not even with portal:access / portal:manage from a custom role', () => {
    for (const teacher of [user(['teacher']), user(['teacher'], ['portal:access', 'portal:manage'])]) {
      expect(sees(teacher)).toBe(false);
      expect(section.allowed(teacher)).toBe(false);
    }
  });

  it('«مدير المركز» and the owner see both; the accountant / assistant / kiosk neither', () => {
    for (const r of ['admin', 'owner']) {
      expect(sees(user([r])), r).toBe(true);
      expect(section.allowed(user([r])), r).toBe(true);
    }
    for (const r of ['accountant', 'assistant', 'kiosk']) {
      expect(sees(user([r])), r).toBe(false);
      expect(section.allowed(user([r])), r).toBe(false);
    }
  });

  it('the panel only while the portal is switched on; the section once it is available', () => {
    const admin = user(['admin']);
    expect(sees(admin, { available: false, enabled: false })).toBe(false);
    expect(sees(admin, { available: true, enabled: false })).toBe(false);
    expect(runInInjectionContext(env({ available: false, enabled: false }, admin), () => section.visible())).toBe(false);
    expect(runInInjectionContext(env({ available: true, enabled: false }, admin), () => section.visible())).toBe(true);
  });

  it('the panel offers «إعدادات البوابة» only for portal:manage (the API\'s canManage), and the notice is the owner\'s', () => {
    const src = readFileSync(join(HERE, 'student-portal-panel.ts'), 'utf8');
    expect(src).toMatch(/@if \(access\(\)\?\.canManage\) \{\s*<a tuiButton[^>]*routerLink="\/settings\/center\/portal"/);
    const sec = readFileSync(resolve(APP, 'features/settings/center/portal.section.ts'), 'utf8');
    expect(sec).toContain("isOwner = computed(() => this.auth.user()?.isOwner === true)");
    expect(sec).toMatch(/@if \(isOwner\(\)\) \{[\s\S]*TID\.portalAdmin\.acceptNotice[\s\S]*\} @else \{[\s\S]*portalAdmin\.notice\.ownerOnly/);
  });
});

describe('the console\'s availability section (platform setting `portal`)', () => {
  it('one entry of the platform settings page (a lazy route), settings:platform; never a @defer block', () => {
    const page = readFileSync(resolve(APP, 'features/admin/settings/platform-settings.page.ts'), 'utf8');
    expect(page).toContain("{ key: 'portal', icon: 'smartphone', perms: ['settings:platform'] }");
    expect(page).toContain("@case ('portal') { <ecms-platform-portal-section /> }");
    expect(page.match(/ecms-platform-portal-section/g)).toHaveLength(1);
    expect(page).not.toContain('@defer');
  });

  it('asks before a change takes the portal away from centers (their portals close at once)', () => {
    expect(availabilityLosses({ allCenters: false, tenantIds: [3] }, { allCenters: false, tenantIds: [3, 5] })).toBe('none');
    expect(availabilityLosses({ allCenters: false, tenantIds: [3] }, { allCenters: true, tenantIds: [3] })).toBe('none');
    expect(availabilityLosses({ allCenters: false, tenantIds: [3, 5] }, { allCenters: false, tenantIds: [5] })).toBe('some');
    expect(availabilityLosses({ allCenters: true, tenantIds: [] }, { allCenters: false, tenantIds: [3] })).toBe('all');
    expect(availabilityLosses({ allCenters: true, tenantIds: [3] }, { allCenters: true, tenantIds: [] })).toBe('none');
    expect(sameIds([3, 5], [5, 3])).toBe(true);
    expect(sameIds([3], [3, 5])).toBe(false);
  });
});

describe('W7 is lazy', () => {
  function files(dir: string): string[] {
    return readdirSync(dir).flatMap((f) => {
      const p = join(dir, f);
      return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') && !p.endsWith('.spec.ts') ? [p] : [];
    });
  }

  it('only lazy pages import features/portal-admin (the panel and the section through the registries\' import())', () => {
    const importers = files(APP)
      .filter((f) => !f.includes(`${join('features', 'portal-admin')}`))
      .filter((f) => /from '[^']*portal-admin\/[^']*'/.test(readFileSync(f, 'utf8')))
      .map((f) => relative(APP, f).split('\\').join('/'))
      .sort();
    expect(importers).toEqual([
      'features/admin/settings/platform-settings.page.ts', // the console's settings page (a lazy route)
      'features/settings/center/portal.section.ts', // itself loaded by EXTRA_SETTINGS_SECTIONS' import()
      'features/website/settings.page.ts', // the website builder (a lazy route): the header switch's helper
    ]);
    const registry = readFileSync(resolve(APP, 'features/form-extensions.ts'), 'utf8');
    expect(registry).toContain("import('./portal-admin/student-portal-panel')");
  });

  it('every form of W7 is a [formGroup] (ReactiveFormsModule has no NgForm: a bare <form> would submit the page itself)', () => {
    for (const f of [...files(HERE), resolve(APP, 'features/settings/center/portal.section.ts')]) {
      for (const tag of readFileSync(f, 'utf8').match(/<form\b[^>]*>/g) ?? []) expect(tag, f).toContain('[formGroup]');
    }
  });

  it('never a router link to /portal (another base: absolute URLs only)', () => {
    for (const f of [...files(HERE), resolve(APP, 'features/settings/center/portal.section.ts')]) {
      const src = readFileSync(f, 'utf8');
      expect(src, f).not.toMatch(/routerLink="\/portal|routerLink\]="'\/portal|navigate\(\['\/portal|navigateByUrl\('\/portal/);
    }
  });
});
