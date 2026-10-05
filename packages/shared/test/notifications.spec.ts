import { describe, expect, it } from 'vitest';
import {
  DEFAULT_NAV_PREFS, DEFAULT_NOTIFICATION_PREFS, MUTABLE_CATEGORIES, NOTIF_CATEGORIES, NOTIF_KINDS, NOTIF_LIMITS, isMutableCategory,
  isNotifKind, notifKindDef, type NavPin,
} from '../src/notifications.js';
import { DEFAULT_USER_SETTINGS, mergeUserSettings, normalizeUserSettings } from '../src/api.js';
import { SEEDED_ROLES, SPECIAL_PERMS, hasPerm } from '../src/perms.js';
import { API } from '../src/routes.js';

const pin = (i: number): NavPin => ({ id: `p${i}`, url: `/m/student?q=${i}`, label: `Pin ${i}`, icon: 'pin', kind: 'filter' });

describe('notification kinds', () => {
  it('map every kind to a known category, severity and a Lucide-style icon name', () => {
    for (const [kind, def] of Object.entries(NOTIF_KINDS)) {
      expect(NOTIF_CATEGORIES, kind).toContain(def.category);
      expect(['info', 'success', 'warning', 'danger'], kind).toContain(def.severity);
      expect(def.icon, kind).toMatch(/^[a-z0-9-]{1,40}$/);
    }
  });

  it('only lets the first four categories be muted', () => {
    expect(MUTABLE_CATEGORIES).toEqual(NOTIF_CATEGORIES.slice(0, 4));
    expect(isMutableCategory('money')).toBe(true);
    expect(isMutableCategory('account')).toBe(false);
    expect(isMutableCategory('announcement')).toBe(false);
  });

  it('falls back to a plain system notice for an unknown kind', () => {
    expect(isNotifKind('payment.collected')).toBe(true);
    expect(isNotifKind('toString')).toBe(false);
    expect(notifKindDef('payment.collected')).toEqual({ category: 'money', severity: 'success', icon: 'banknote' });
    expect(notifKindDef('future.kind')).toEqual({ category: 'system', severity: 'info', icon: 'bell' });
  });

  it('let the seeded admin send announcements', () => {
    expect(SPECIAL_PERMS['announcement:send']).toEqual({ ar: 'إرسال الإعلانات', en: 'Send announcements' });
    const admin = SEEDED_ROLES.find((r) => r.key === 'admin')!;
    expect(hasPerm(admin.permissions, 'announcement:send')).toBe(true);
    for (const key of ['secretary', 'accountant', 'teacher', 'assistant']) {
      expect(hasPerm(SEEDED_ROLES.find((r) => r.key === key)!.permissions, 'announcement:send'), key).toBe(false);
    }
  });

  it('builds the notification routes', () => {
    expect(API.notifications.read(7)).toBe('/api/notifications/7/read');
    expect(API.notifications.remove(7)).toBe('/api/notifications/7');
    expect(API.notifications.stream).toBe('/api/notifications/stream');
  });
});

describe('user settings: notificationPrefs and nav', () => {
  it('fills missing, null and empty stored values with fresh defaults', () => {
    const s = normalizeUserSettings({ lang: 'en', nav: {}, notificationPrefs: null });
    expect(s.lang).toBe('en');
    expect(s.nav).toEqual(DEFAULT_NAV_PREFS);
    expect(s.notificationPrefs).toEqual(DEFAULT_NOTIFICATION_PREFS);
    expect(normalizeUserSettings(null)).toEqual(DEFAULT_USER_SETTINGS);
    // nested objects are copies: changing them never touches the shared defaults
    s.nav.pins.push(pin(1));
    s.notificationPrefs.muted.push('money');
    expect(DEFAULT_NAV_PREFS.pins).toEqual([]);
    expect(DEFAULT_NOTIFICATION_PREFS.muted).toEqual([]);
  });

  it('merges notificationPrefs per field', () => {
    const a = mergeUserSettings(DEFAULT_USER_SETTINGS, { notificationPrefs: { muted: ['money', 'groups'] } });
    expect(a.notificationPrefs).toEqual({ muted: ['money', 'groups'], desktop: false });
    expect(mergeUserSettings(a, { notificationPrefs: { desktop: true } }).notificationPrefs).toEqual({ muted: ['money', 'groups'], desktop: true });
  });

  it('merges nav.open per key (null forgets) and keeps pins unless sent', () => {
    const a = mergeUserSettings(DEFAULT_USER_SETTINGS, { nav: { open: { students: true, finance: false }, pins: [pin(1), pin(2)] } });
    const b = mergeUserSettings(a, { nav: { open: { finance: true, groups: true } } });
    expect(b.nav.open).toEqual({ students: true, finance: true, groups: true });
    expect(b.nav.pins.map((p) => p.id)).toEqual(['p1', 'p2']);
    const c = mergeUserSettings(b, { nav: { open: { students: null }, pins: [pin(3)] } });
    expect(c.nav.open).toEqual({ finance: true, groups: true });
    expect(c.nav.pins.map((p) => p.id)).toEqual(['p3']);
    expect(mergeUserSettings(c, { nav: { pins: [] } }).nav.pins).toEqual([]);
    expect(a.nav.open).toEqual({ students: true, finance: false }); // the input is not mutated
  });

  it('keeps at most navOpenKeysMax open keys, dropping the least recently set', () => {
    let s = DEFAULT_USER_SETTINGS;
    for (let i = 0; i < NOTIF_LIMITS.navOpenKeysMax + 3; i++) s = mergeUserSettings(s, { nav: { open: { [`g${i}`]: true } } });
    expect(Object.keys(s.nav.open)).toHaveLength(NOTIF_LIMITS.navOpenKeysMax);
    expect(s.nav.open).not.toHaveProperty('g2');
    s = mergeUserSettings(s, { nav: { open: { g3: false } } }); // re-set: now the newest, g4 is the oldest
    s = mergeUserSettings(s, { nav: { open: { extra: true } } });
    const keys = Object.keys(s.nav.open);
    expect(keys).toHaveLength(NOTIF_LIMITS.navOpenKeysMax);
    expect(keys).not.toContain('g4');
    expect(keys.slice(-2)).toEqual(['g3', 'extra']);
    expect(s.nav.open['g3']).toBe(false);
  });
});
