import { describe, expect, it } from 'vitest';
import { DEFAULT_USER_SETTINGS, PLATFORM_ROLES, SEEDED_ROLES, platformPermsFor, type PermUser, type UserSettings } from '@ecms/shared';
import { CONTENT_HOME, KIOSK_HOME, PLATFORM_HOME, isSafeReturnUrl, landingUrl, platformHome, staffEntryHref } from './landing';

const settings = (home: string): UserSettings => ({ ...DEFAULT_USER_SETTINGS, home });
const user = (perms: string[], roles: string[] = ['secretary'], isOwner = false): PermUser => ({ isOwner, roles, perms });
const kioskRole = SEEDED_ROLES.find((r) => r.key === 'kiosk')!;

describe('landingUrl: where a user lands after signing in', () => {
  it('the platform console → its dashboard (/admin/dashboard under the console\'s base), whatever the settings say', () => {
    expect(PLATFORM_HOME).toBe('/dashboard');
    expect(landingUrl(true, settings('/pos'), user(['*']))).toBe(PLATFORM_HOME);
    expect(landingUrl(true, null, user(['dashboard:read'], ['sales']))).toBe(PLATFORM_HOME);
  });

  it('every platform role lands on a console page it may read: the dashboard, the CMS\'s pages list for the content role', () => {
    const homes = Object.fromEntries(PLATFORM_ROLES.map((r) => [r, landingUrl(true, null, user([...platformPermsFor(r)], [r], r === 'owner'))]));
    expect(homes).toEqual({ owner: PLATFORM_HOME, sales: PLATFORM_HOME, support: PLATFORM_HOME, accounting: PLATFORM_HOME, content: CONTENT_HOME });
    expect(CONTENT_HOME).toBe('/content/pages');
    // each home's own permission: the dashboard (dashboard:read, every role), /admin/content (cms:edit)
    for (const r of PLATFORM_ROLES) {
      const perms = platformPermsFor(r);
      expect(perms.includes('*') || perms.includes(homes[r] === CONTENT_HOME ? 'cms:edit' : 'dashboard:read')).toBe(true);
    }
    // a session without its permission list: the role's own (as the side menu reads it)
    expect(platformHome(user([], ['content']))).toBe(CONTENT_HOME);
    expect(platformHome(user([], ['sales']))).toBe(PLATFORM_HOME);
    expect(platformHome(null)).toBe(PLATFORM_HOME);
  });

  it('a center user → the home page they chose (only a safe in-app path), else the dashboard', () => {
    expect(landingUrl(false, settings('/pos'), user(['payment:collect']))).toBe('/pos');
    expect(landingUrl(false, settings('/attendance'))).toBe('/attendance');
    expect(landingUrl(false, settings('//evil.example'))).toBe('/');
    expect(landingUrl(false, null)).toBe('/');
  });

  it('a kiosk-only device account (the seeded «جهاز الحضور الذاتي» role) always lands on /kiosk, whatever its settings say', () => {
    expect(KIOSK_HOME).toBe('/kiosk');
    expect(landingUrl(false, settings('/m/student'), user(kioskRole.permissions, ['kiosk']))).toBe('/kiosk');
    expect(landingUrl(false, null, user(['kiosk:checkin'], ['custom']))).toBe('/kiosk');
  });

  it('not a kiosk-only account: the owner, a staff role that also has kiosk:checkin, a user with no permission at all', () => {
    expect(landingUrl(false, settings('/'), user(['kiosk:checkin'], ['owner'], true))).toBe('/');
    expect(landingUrl(false, settings('/pos'), user(['kiosk:checkin', 'attendance:mark']))).toBe('/pos');
    expect(landingUrl(false, settings('/'), user([]))).toBe('/');
  });
});

describe('isSafeReturnUrl', () => {
  it('same-app absolute paths only', () => {
    expect(isSafeReturnUrl('/kiosk')).toBe(true);
    expect(isSafeReturnUrl('/pos?x=1')).toBe(true);
    expect(isSafeReturnUrl('//evil')).toBe(false);
    expect(isSafeReturnUrl('/\\evil')).toBe(false);
    expect(isSafeReturnUrl('/login')).toBe(false);
    expect(isSafeReturnUrl('https://x')).toBe(false);
    expect(isSafeReturnUrl(null)).toBe(false);
  });
});

describe('staffEntryHref: a center with its website on makes /admin the staff entry (Phase 3)', () => {
  const on = { isPlatform: false, siteEnabled: true, baseHref: '/' };
  it('no website (every center today), the platform, or already under /admin: navigate in-app exactly as before', () => {
    for (const path of ['/', '/m/student', '/attendance', '/pos', '/kiosk']) {
      expect(staffEntryHref(path, { ...on, siteEnabled: false }), path).toBeNull();
      expect(staffEntryHref(path, { ...on, isPlatform: true }), path).toBeNull();
      expect(staffEntryHref(path, { ...on, baseHref: '/admin' }), path).toBeNull();
    }
  });

  it('website on, at the root base: one full load to /admin<path>', () => {
    expect(staffEntryHref('/', on)).toBe('/admin');
    expect(staffEntryHref('/m/student?q=1', on)).toBe('/admin/m/student?q=1');
    expect(staffEntryHref(landingUrl(false, settings('/attendance'), user(['attendance:mark'])), on)).toBe('/admin/attendance');
  });

  it('the full-screen pages stay at the root (the reception PC and the door device bookmark them); nothing unsafe passes', () => {
    for (const path of ['/pos', '/kiosk', '/print/cards?ids=1', '/print/receipt/3', landingUrl(false, null, user(kioskRole.permissions, ['kiosk']))]) {
      expect(staffEntryHref(path, on), path).toBeNull();
    }
    for (const path of ['//evil.com', 'https://evil.com', '/login', '/\\evil']) expect(staffEntryHref(path, on), path).toBeNull();
    expect(staffEntryHref('/positions', on)).toBe('/admin/positions'); // only /pos itself, not a prefix
  });
});
