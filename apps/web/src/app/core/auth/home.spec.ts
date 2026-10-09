import { describe, expect, it } from 'vitest';
import { DEFAULT_USER_SETTINGS, SEEDED_ROLES, type PermUser, type UserSettings } from '@ecms/shared';
import { KIOSK_HOME, PLATFORM_HOME, isSafeReturnUrl, landingUrl } from './landing';

const settings = (home: string): UserSettings => ({ ...DEFAULT_USER_SETTINGS, home });
const user = (perms: string[], roles: string[] = ['secretary'], isOwner = false): PermUser => ({ isOwner, roles, perms });
const kioskRole = SEEDED_ROLES.find((r) => r.key === 'kiosk')!;

describe('landingUrl: where a user lands after signing in', () => {
  it('the platform console → its dashboard (/admin/dashboard under the console\'s base), whatever the settings say', () => {
    expect(PLATFORM_HOME).toBe('/dashboard');
    expect(landingUrl(true, settings('/pos'), user(['*']))).toBe(PLATFORM_HOME);
    expect(landingUrl(true, null, user(['dashboard:read'], ['sales']))).toBe(PLATFORM_HOME);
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
