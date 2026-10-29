/**
 * The portal's shared contract (p4-0, docs/CONTRACTS.md «Phase 4 (portal) — step 0 p4-0»): the leak check, the phone
 * and link helpers, the routes' namespaces, the permissions and their seeded roles, the defaults, the notices and the
 * request validators.
 */
import { describe, expect, it } from 'vitest';
import {
  API, CENTER_SPA_ROOT_PATHS, DEFAULT_PLATFORM_SETTINGS, ROBOTS_DISALLOW, SITE_PATHS, matchesAnyPath, DEFAULT_PORTAL_SETTINGS, PORTAL_ERRORS, PORTAL_LIMITS, PORTAL_LINK_TOKEN_RE, PORTAL_PATHS, PORTAL_PRIVACY_NOTICE,
  PORTAL_PROCESSOR_NOTICE, PORTAL_SECTIONS, PortalLinkSchema, PortalOtpRequestSchema, PortalSettingsWriteSchema, SEEDED_ROLES, SPECIAL_PERMS,
  canManagePortal, canManagePortalAccess, forbiddenPortalKeys, hasPerm, maskPortalPhone, parsePlatformSetting, portalAudience, portalAvailableFor,
  portalLoginUrl, portalSectionsView, renderPortalNotice, maskPortalLoginToken, PORTAL_LOGIN_TOKEN_SCRUB_SQL, type PermUser,
} from '../src/index.js';

const role = (key: string) => SEEDED_ROLES.find((r) => r.key === key)!.permissions;
const user = (roles: string[], perms: string[], isOwner = false): PermUser => ({ isOwner, roles, perms });

/** Every string leaf of a routes object (functions called with 7). */
function paths(o: unknown): string[] {
  if (typeof o === 'string') return [o];
  if (typeof o === 'function') return paths((o as (n: number) => unknown)(7));
  if (o && typeof o === 'object') return Object.values(o).flatMap(paths);
  return [];
}

describe('portal: the leak check', () => {
  it('finds forbidden keys at any depth, case-insensitively, with their paths', () => {
    const payload = { children: [{ id: 1, name: 'أحمد', Phone: '+201012345678' }], center: { nameAr: 'x', notes: 'y' }, deep: [[{ nationalId: '1' }]] };
    expect(forbiddenPortalKeys(payload)).toEqual(['children[0].Phone', 'center.notes', 'deep[0][0].nationalId']);
  });

  it('allows the user\'s own masked phone and clean DTOs', () => {
    expect(forbiddenPortalKeys({ phoneMasked: '010****5678', notice: { required: 1, accepted: null }, studentCount: 2, lang: 'ar' })).toEqual([]);
    expect(forbiddenPortalKeys({ rows: [{ date: '2026-10-01', status: 'present', group: 'G', subject: null, teacher: 'أ. أحمد', otherGroup: false }] })).toEqual([]);
  });

  it('money keys only while the center shows money', () => {
    const balance = { dueNow: 300, overdue: 0, totalOpen: 300, nextDue: null, credit: 0 };
    expect(forbiddenPortalKeys(balance)).toEqual(['dueNow', 'overdue', 'totalOpen', 'credit']);
    expect(forbiddenPortalKeys(balance, { money: true })).toEqual([]);
    expect(forbiddenPortalKeys({ rows: [{ receiptUrl: 'https://x/r/abc', amount: 5 }] })).toEqual(['rows[0].receiptUrl', 'rows[0].amount']);
    // a phone stays forbidden with money on
    expect(forbiddenPortalKeys({ guardianPhone: 'x' }, { money: true })).toEqual(['guardianPhone']);
  });
});

describe('portal: phones, links, audience', () => {
  it('masks the user\'s own phone in the local format', () => {
    expect(maskPortalPhone('+201012345678')).toBe('010****5678');
    expect(maskPortalPhone('+201512345678')).toBe('015****5678');
    expect(maskPortalPhone('123')).toBe('****');
  });

  it('builds an absolute login link with the token in the fragment', () => {
    const token = 'A'.repeat(43);
    expect(PORTAL_LINK_TOKEN_RE.test(token)).toBe(true);
    expect(portalLoginUrl('https://demo.ecms.tadreb.live/', token)).toBe(`https://demo.ecms.tadreb.live/portal/login#t=${token}`);
    expect(PORTAL_LINK_TOKEN_RE.test('short')).toBe(false);
    expect(PORTAL_PATHS.student(5)).toBe('/portal/s/5');
  });

  it('a portal audience is never a staff or console one', () => {
    expect(portalAudience(5)).toBe('p:5');
    expect(portalAudience(5)).not.toBe('t:5');
    expect(portalAudience(5)).not.toBe('platform');
  });
});

describe('portal: the SPA path on center hosts', () => {
  it('/portal/** is an SPA root path, never a site page (Caddy: the SPA in both center states), and robots disallow it', () => {
    for (const p of [PORTAL_PATHS.home, PORTAL_PATHS.login, PORTAL_PATHS.student(3), PORTAL_PATHS.devices]) {
      expect(matchesAnyPath(CENTER_SPA_ROOT_PATHS, p), p).toBe(true);
      expect(matchesAnyPath(SITE_PATHS, p), p).toBe(false);
    }
    expect(ROBOTS_DISALLOW.center).toContain('/portal');
  });
});

describe('portal: routes', () => {
  it('every portal route is under /api/portal/, the public ones under /api/portal/auth/, staff ones under /api/portal-admin/', () => {
    const portal = paths(API.portal);
    expect(portal.length).toBeGreaterThan(15);
    for (const p of portal) expect(p).toMatch(/^\/api\/portal\/[a-z]/);
    for (const p of paths(API.portal.auth)) expect(p).toMatch(/^\/api\/portal\/auth\/[a-z]+$/);
    const nonAuth = portal.filter((p) => !paths(API.portal.auth).includes(p));
    for (const p of nonAuth) expect(p.startsWith('/api/portal/auth/')).toBe(false);
    for (const p of paths(API.portalAdmin)) expect(p).toMatch(/^\/api\/portal-admin\/[a-z]/);
  });

  it('the student sections cover every switchable section and the money ones', () => {
    const keys = Object.keys(API.portal.student(1));
    for (const s of PORTAL_SECTIONS) expect(keys).toContain(s);
    expect(keys).toEqual(expect.arrayContaining(['overview', 'balance', 'receipts']));
  });
});

describe('portal: permissions', () => {
  it('two special permissions with Arabic and English labels', () => {
    expect(SPECIAL_PERMS['portal:manage']?.ar).toBeTruthy();
    expect(SPECIAL_PERMS['portal:access']?.en).toBeTruthy();
  });

  it('admin holds both, the secretary (the front desk) access only, nobody else either', () => {
    expect(hasPerm(role('admin'), 'portal:manage')).toBe(true);
    expect(hasPerm(role('admin'), 'portal:access')).toBe(true);
    expect(hasPerm(role('secretary'), 'portal:access')).toBe(true);
    expect(hasPerm(role('secretary'), 'portal:manage')).toBe(false);
    for (const k of ['accountant', 'teacher', 'assistant', 'kiosk']) {
      expect(hasPerm(role(k), 'portal:access'), k).toBe(false);
      expect(hasPerm(role(k), 'portal:manage'), k).toBe(false);
    }
  });

  it('never a teacher-limited user, whatever their roles grant; the owner always', () => {
    const teacher = user(['teacher'], [...role('teacher'), 'portal:manage', 'portal:access']);
    expect(canManagePortal(teacher)).toBe(false);
    expect(canManagePortalAccess(teacher)).toBe(false);
    expect(canManagePortal(user(['admin'], role('admin')))).toBe(true);
    expect(canManagePortalAccess(user(['secretary'], role('secretary')))).toBe(true);
    expect(canManagePortal(user(['secretary'], role('secretary')))).toBe(false);
    expect(canManagePortal(user(['owner'], ['*'], true))).toBe(true);
  });
});

describe('portal: defaults and the platform\'s availability', () => {
  it('the portal is off, money hidden, SMS off, students\' own numbers off, active students only, every section on', () => {
    expect(DEFAULT_PORTAL_SETTINGS.enabled).toBe(false);
    expect(DEFAULT_PORTAL_SETTINGS.allowGuardians).toBe(true);
    expect(DEFAULT_PORTAL_SETTINGS.allowStudents).toBe(false);
    expect(DEFAULT_PORTAL_SETTINGS.showMoney).toBe(false);
    expect(DEFAULT_PORTAL_SETTINGS.smsFallback).toBe(false);
    expect(DEFAULT_PORTAL_SETTINGS.allowedStatuses).toEqual(['active']);
    expect(Object.values(DEFAULT_PORTAL_SETTINGS.sections).every(Boolean)).toBe(true);
    expect(Object.keys(DEFAULT_PORTAL_SETTINGS.sections).sort()).toEqual([...PORTAL_SECTIONS].sort());
    expect(portalSectionsView(DEFAULT_PORTAL_SETTINGS)).toEqual({ ...DEFAULT_PORTAL_SETTINGS.sections });
    expect(portalSectionsView({ ...DEFAULT_PORTAL_SETTINGS, showMoney: true })).toEqual({ ...DEFAULT_PORTAL_SETTINGS.sections, balance: true, receipts: true });
    // the stored JSON: a missing key reads as on, an unknown one is dropped, false stays false
    expect(portalSectionsView({ sections: { marks: false, extra: true } as never, showMoney: false }))
      .toEqual({ attendance: true, marks: false, results: true, exams: true, schedule: true, lms: true, books: true });
  });

  it('the platform makes it available to no center by default; listed or all', () => {
    expect(DEFAULT_PLATFORM_SETTINGS.portal).toEqual({ allCenters: false, tenantIds: [] });
    expect(portalAvailableFor(DEFAULT_PLATFORM_SETTINGS.portal, 1)).toBe(false);
    expect(portalAvailableFor({ allCenters: false, tenantIds: [3, 4] }, 4)).toBe(true);
    expect(portalAvailableFor({ allCenters: true, tenantIds: [] }, 9)).toBe(true);
    expect(parsePlatformSetting('portal', { allCenters: false, tenantIds: [1, 1] })).toBeNull();
    expect(parsePlatformSetting('portal', { allCenters: true, tenantIds: [] })).toEqual({ allCenters: true, tenantIds: [] });
  });

  it('every error has a status and both languages', () => {
    for (const [code, e] of Object.entries(PORTAL_ERRORS)) {
      expect(e.status, code).toBeGreaterThanOrEqual(400);
      expect(e.message.ar, code).toBeTruthy();
      expect(e.message.en, code).toBeTruthy();
    }
    expect(PORTAL_ERRORS.portal_disabled.status).toBe(404);
    expect(PORTAL_ERRORS.portal_no_access.status).toBe(401);
  });
});

describe('portal: the notices', () => {
  it('versioned, both languages in every paragraph, only {{center}} interpolated', () => {
    for (const n of [PORTAL_PRIVACY_NOTICE, PORTAL_PROCESSOR_NOTICE]) {
      expect(n.version).toBeGreaterThanOrEqual(1);
      expect(n.title.ar && n.title.en).toBeTruthy();
      expect(n.body.length).toBeGreaterThan(2);
      for (const p of n.body) {
        expect(p.ar.trim() && p.en.trim()).toBeTruthy();
        for (const m of `${p.ar} ${p.en}`.matchAll(/\{\{(\w+)\}\}/g)) expect(m[1]).toBe('center');
      }
    }
  });

  it('renders the center\'s name in the reader\'s language', () => {
    const ar = renderPortalNotice(PORTAL_PRIVACY_NOTICE, 'ar', 'مركز النور');
    expect(ar.join(' ')).toContain('مركز النور');
    expect(ar.join(' ')).not.toContain('{{');
    expect(renderPortalNotice(PORTAL_PRIVACY_NOTICE, 'en', 'Al Nour').join(' ')).toContain('Al Nour');
  });

  it('Egyptian MSA: «رقم المحمول», no colloquial words', () => {
    const all = [PORTAL_PRIVACY_NOTICE, PORTAL_PROCESSOR_NOTICE].flatMap((n) => [n.title.ar, ...n.body.map((p) => p.ar)])
      .concat(Object.values(PORTAL_ERRORS).map((e) => e.message.ar)).join(' ');
    expect(all).toContain('رقم المحمول');
    for (const w of ['الموبايل', 'الجوال', 'مش ', 'عشان', 'دلوقتي', 'السنتر', 'اللينك']) expect(all, w).not.toContain(w);
  });
});

describe('portal: request validators', () => {
  it('phones in any Egyptian format become E.164; landlines and junk are refused', () => {
    expect(PortalOtpRequestSchema.parse({ phone: '010 1234 5678' }).phone).toBe('+201012345678');
    expect(PortalOtpRequestSchema.parse({ phone: '+20 101 234 5678', lang: 'en' })).toMatchObject({ phone: '+201012345678', lang: 'en' });
    expect(PortalOtpRequestSchema.safeParse({ phone: '0223456789' }).success).toBe(false);
    expect(PortalOtpRequestSchema.safeParse({ phone: 'abc' }).success).toBe(false);
  });

  it('a link token is 43 base64url characters', () => {
    expect(PortalLinkSchema.safeParse({ token: 'x'.repeat(43) }).success).toBe(true);
    expect(PortalLinkSchema.safeParse({ token: 'x'.repeat(42) }).success).toBe(false);
  });

  it('settings writes are strict, the cap bounded, statuses known and unique', () => {
    expect(PortalSettingsWriteSchema.safeParse({ enabled: true, dailyOtpCap: 10 }).success).toBe(true);
    expect(PortalSettingsWriteSchema.safeParse({ dailyOtpCap: PORTAL_LIMITS.dailyOtpCapMax + 1 }).success).toBe(false);
    expect(PortalSettingsWriteSchema.safeParse({ allowedStatuses: [] }).success).toBe(false);
    expect(PortalSettingsWriteSchema.safeParse({ allowedStatuses: ['active', 'active'] }).success).toBe(false);
    expect(PortalSettingsWriteSchema.safeParse({ allowedStatuses: ['archived'] }).success).toBe(false);
    expect(PortalSettingsWriteSchema.safeParse({ processorNoticeVersion: 1 }).success).toBe(false);
    expect(PortalSettingsWriteSchema.safeParse({ sections: { attendance: false } }).success).toBe(false);
  });
});

describe('portal: login tokens masked in kept text (Q5-R1 / R2)', () => {
  const T = 'k3J9xQ2vT8mN4pR6wZ1aBcD5eF7gH9iJ0kL2mN4oP6q';
  const base = 'https://amal.ecms.tadreb.live/portal/login';
  it('every spelling the portal would read: the first or any &-parameter of the fragment, typed or encoded once / twice, any case', () => {
    const forms = ['#t=', '#T=', '%23t=', '%23T=', '#t%3D', '%23t%3d', '#x=1&t=', '#&t=', '%23x=1%26t%3D', '%2523t%253D', '#x=1%2526t%253D'];
    for (const f of forms) {
      const masked = maskPortalLoginToken(`الرابط: ${base}${f}${T} شكرًا`);
      expect(masked, f).not.toContain(T);
      expect(masked, f).toMatch(/t(=|%3D|%253D)…/i);
    }
    // two tokens, punctuation, Arabic right after, a wrapper's query after the fragment
    expect(maskPortalLoginToken(`(${base}#t=${T}). و ${base}#t=${T}شكرًا`)).toBe(`(${base}#t=…). و ${base}#t=…شكرًا`);
    expect(maskPortalLoginToken(`https://wrap.example/r?u=${base}#t=${T}&utm_source=wa`)).toBe(`https://wrap.example/r?u=${base}#t=…&utm_source=wa`);
  });
  it('leaves text without a fragment parameter t alone (a video\'s ?t=120s, a hashtag)', () => {
    for (const t of ['https://youtu.be/x?v=1&t=120s', '#واجب t=1', '#tag', 'a=b&t=c']) expect(maskPortalLoginToken(t)).toBe(t);
  });
  it('the database scrub\'s pattern masks at least what the text mask masks (POSIX-compatible: no lookaround, no lazy quantifier)', () => {
    const re = new RegExp(PORTAL_LOGIN_TOKEN_SCRUB_SQL.pattern, 'gi');
    for (const f of ['#t=', '%23T=', '#x=1&t=', '#&t=', '%23x=1%26t%3D', '%2523t%253D']) {
      expect(`${base}${f}${T}`.replace(re, '$1t$2…'), f).not.toContain(T);
    }
    expect(PORTAL_LOGIN_TOKEN_SCRUB_SQL.pattern).not.toMatch(/\(\?[=!<]|\*\?|\+\?/);
    expect(PORTAL_LOGIN_TOKEN_SCRUB_SQL.replacement).toBe('\\1t\\2…');
  });
});
