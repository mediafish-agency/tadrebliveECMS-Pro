/**
 * The p4-0 registrations (Phase 4): the student page's «البوابة» form extension and the center-settings «بوابة الطلاب
 * وأولياء الأمور» section show nothing while the platform has not made the portal available / the center has not
 * switched it on, and never to a teacher-limited user.
 */
import '@angular/compiler'; // JIT for the partially compiled Angular packages (no TestBed in these node tests)
import { Injector, runInInjectionContext, signal } from '@angular/core';
import { describe, expect, it } from 'vitest';
import { SEEDED_ROLES, TID, type PortalBootFlags, type SessionUser } from '@ecms/shared';
import { AuthService } from '../core/auth/auth.service';
import { AppContext } from '../core/context/app-context';
import { FORM_EXTENSION_LIST } from './form-extensions';
import { EXTRA_SETTINGS_SECTIONS } from './settings/center/extra-sections';

const perms = (role: string) => SEEDED_ROLES.find((r) => r.key === role)!.permissions;
const user = (role: string): SessionUser => ({ id: 1, name: role, login: role, kind: 'tenant', isOwner: role === 'owner', roles: [role], perms: perms(role), teacherId: null } as unknown as SessionUser);

function env(portal: PortalBootFlags, u: SessionUser | null) {
  return Injector.create({
    providers: [
      { provide: AppContext, useValue: { portal: signal(portal) } },
      { provide: AuthService, useValue: { user: signal(u) } },
    ],
  });
}

describe('the student page\'s «البوابة» extension', () => {
  const ext = FORM_EXTENSION_LIST.find((e) => e.key === 'portal')!;
  const visible = (portal: PortalBootFlags, role: string | null) => runInInjectionContext(env(portal, role ? user(role) : null), () => ext.visible());

  it('is the student model\'s, its panel a lazy chunk (no static import of it), its test id TID.form.tab(\'portal\')', async () => {
    expect(ext.model).toBe('student');
    expect(ext.testId).toBe(TID.form.tab('portal'));
    const { readFileSync } = await import('node:fs');
    const src = readFileSync(new URL('./form-extensions.ts', import.meta.url), 'utf8');
    expect(src).toContain("import('./portal-admin/student-portal-panel')");
    expect(src).not.toMatch(/^import[^;]*portal-admin/m);
  });

  it('only while the portal is switched on, for portal:access (admin, the front desk, the owner) — never a teacher', () => {
    const on = { available: true, enabled: true };
    expect(visible({ available: false, enabled: false }, 'admin')).toBe(false);
    expect(visible({ available: true, enabled: false }, 'admin')).toBe(false);
    for (const r of ['owner', 'admin', 'secretary']) expect(visible(on, r), r).toBe(true);
    for (const r of ['teacher', 'accountant', 'assistant', 'kiosk']) expect(visible(on, r), r).toBe(false);
    expect(visible(on, null)).toBe(false);
  });
});

describe('the center-settings «بوابة الطلاب وأولياء الأمور» section', () => {
  const sec = EXTRA_SETTINGS_SECTIONS.find((s) => s.key === 'portal')!;

  it('only once the platform made the portal available, for portal:manage (never the front desk or a teacher)', () => {
    expect(runInInjectionContext(env({ available: false, enabled: false }, null), () => sec.visible())).toBe(false);
    expect(runInInjectionContext(env({ available: true, enabled: false }, null), () => sec.visible())).toBe(true);
    for (const r of ['owner', 'admin']) expect(sec.allowed(user(r)), r).toBe(true);
    for (const r of ['secretary', 'teacher', 'accountant']) expect(sec.allowed(user(r)), r).toBe(false);
  });
});
