/**
 * Users + settings services against the local tenant DB (`scripts/dev-tenant-db.sh a3`).
 * Lives under test/import because that is A3's test folder. Skipped when the DB is unreachable.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, like } from 'drizzle-orm';
import { DEFAULT_USER_SETTINGS } from '@ecms/shared';
import { pg } from '../../src/db/pg.js';
import { roles, sequences, userRoles, userSettings, users } from '../../src/db/tenant.schema.js';
import type { TenantDb } from '../../src/db/types.js';
import { verifyPassword } from '../../src/auth/password.js';
import { getHooks } from '../../src/registry/hooks.js';
import { UsersService } from '../../src/modules/users/users.service.js';
import { UsersHooks } from '../../src/modules/users/users.hooks.js';
import { SettingsService, mergeUserSettings } from '../../src/modules/settings/settings.service.js';
import { CenterSettingsPatchSchema, UserSettingsPatchSchema } from '../../src/modules/settings/settings.schemas.js';
import { devTenantDb, testOwner, withTenant } from '../helpers/tenant-ctx.js';

const NAME = process.env['ECMS_IMPORT_TEST_DB'] ?? 'a3';

async function dbReady(): Promise<boolean> {
  const c = new pg.Client({ host: 'localhost', port: 5433, user: 'ecms_app', password: 'ecms_dev_pw', database: `ecms_t_${NAME}`, connectionTimeoutMillis: 2000 });
  try {
    await c.connect();
    await c.query('select 1 from users limit 1');
    return true;
  } catch {
    return false;
  } finally {
    await c.end().catch(() => undefined);
  }
}
const ready = await dbReady();

describe('settings schemas & merge (pure)', () => {
  it('merges listPrefs per model and deletes with null', () => {
    const a = mergeUserSettings(DEFAULT_USER_SETTINGS, { lang: 'en', listPrefs: { student: { columns: ['code'] } } });
    const b = mergeUserSettings(a, { listPrefs: { group: { order: 'name asc' } } });
    expect(b.lang).toBe('en');
    expect(Object.keys(b.listPrefs).sort()).toEqual(['group', 'student']);
    expect(mergeUserSettings(b, { listPrefs: { student: null } }).listPrefs).toEqual({ group: { order: 'name asc' } });
  });
  it('rejects external home routes and unknown keys', () => {
    expect(UserSettingsPatchSchema.safeParse({ home: '//evil.example' }).success).toBe(false);
    expect(UserSettingsPatchSchema.safeParse({ home: '/attendance' }).success).toBe(true);
    expect(UserSettingsPatchSchema.safeParse({ admin: true }).success).toBe(false);
  });
  it('limits notificationPrefs and nav (menu state, favorites)', () => {
    const ok = (v: unknown) => UserSettingsPatchSchema.safeParse(v).success;
    const pin = (over: Record<string, unknown> = {}) => ({ id: 'p1', url: '/m/student?q=abc', label: 'طلاب الثالث', icon: 'graduation-cap', kind: 'filter', ...over });
    expect(ok({ notificationPrefs: { muted: ['money', 'system'], desktop: true } })).toBe(true);
    expect(ok({ notificationPrefs: { desktop: false } })).toBe(true);
    expect(ok({ notificationPrefs: { muted: ['account'] } })).toBe(false);
    expect(ok({ notificationPrefs: { muted: ['money', 'money'] } })).toBe(false);
    expect(ok({ notificationPrefs: { sound: true } })).toBe(false);

    expect(ok({ nav: { open: { students: true, finance: null } } })).toBe(true);
    expect(ok({ nav: { open: Object.fromEntries(Array.from({ length: 17 }, (_, i) => [`g${i}`, true])) } })).toBe(false);
    expect(ok({ nav: { open: { ['x'.repeat(41)]: true } } })).toBe(false);
    expect(ok({ nav: { open: { 'a b': true } } })).toBe(false);
    expect(ok({ nav: { pins: [pin()] } })).toBe(true);
    expect(ok({ nav: { pins: Array.from({ length: 12 }, (_, i) => pin({ id: `p${i}` })) } })).toBe(true);
    expect(ok({ nav: { pins: Array.from({ length: 13 }, (_, i) => pin({ id: `p${i}` })) } })).toBe(false);
    expect(ok({ nav: { pins: [pin(), pin()] } })).toBe(false);
    for (const url of ['//evil.example', 'https://evil.example', '/\\evil.example', '/a\\b', '/a b', `/${'x'.repeat(500)}`]) {
      expect(ok({ nav: { pins: [pin({ url })] } }), url).toBe(false);
    }
    expect(ok({ nav: { pins: [pin({ id: 'x'.repeat(41) })] } })).toBe(false);
    expect(ok({ nav: { pins: [pin({ label: 'x'.repeat(61) })] } })).toBe(false);
    expect(ok({ nav: { pins: [pin({ icon: '@tui.pin' })] } })).toBe(false);
    expect(ok({ nav: { pins: [pin({ kind: 'report' })] } })).toBe(false);
    expect(ok({ nav: { pins: [pin({ extra: 1 })] } })).toBe(false);
    expect(ok({ home: '/\\evil.example' })).toBe(false);
  });
  it('normalizes center phones and validates ranges', () => {
    const ok = CenterSettingsPatchSchema.safeParse({ phone: '٠٢٢٣٤٥٦٧٨٩', whatsapp: '01012345678', workingDays: [6, 0, 1] });
    expect(ok.success && ok.data).toMatchObject({ phone: '+20223456789', whatsapp: '+201012345678' });
    expect(CenterSettingsPatchSchema.safeParse({ whatsapp: '0223456789' }).success).toBe(false);
    expect(CenterSettingsPatchSchema.safeParse({ workingDays: [1, 1] }).success).toBe(false);
    expect(CenterSettingsPatchSchema.safeParse({ academicYearStart: '2026-09-01', academicYearEnd: '2026-01-01' }).success).toBe(false);
  });
});

describe.skipIf(!ready)('users & settings (tenant DB)', () => {
  let db: TenantDb;
  let pool: pg.Pool;
  let ownerRoleId: number;
  let secretaryRoleId: number;
  const svc = new UsersService();
  const settings = new SettingsService();
  const run = Date.now().toString(36);
  const phone = (n: number) => `012${String(Date.now() + n).slice(-8)}`;

  beforeAll(async () => {
    ({ db, pool } = devTenantDb(NAME));
    new UsersHooks().onModuleInit();
    for (const r of [
      { key: 'owner', nameAr: 'المالك', nameEn: 'Owner', permissions: ['*'], isSystem: true },
      { key: 'secretary', nameAr: 'السكرتير', nameEn: 'Secretary', permissions: ['student:read'], isSystem: true },
    ]) await db.insert(roles).values(r).onConflictDoNothing();
    const all = await db.select().from(roles);
    ownerRoleId = all.find((r) => r.key === 'owner')!.id;
    secretaryRoleId = all.find((r) => r.key === 'secretary')!.id;
    // isolate the "last owner" rule from earlier runs
    await db.update(users).set({ active: false }).where(like(users.login, 'a3t-%'));
  });
  afterAll(async () => pool?.end());

  it('creates a user with a generated password, phone login, roles and settings', async () => {
    await withTenant(db, async () => {
      const p = phone(1);
      const res = await svc.create({ name: 'منى السكرتيرة', phone: p, roleIds: [secretaryRoleId] });
      expect(res.login).toBe(p);
      expect(res.password).toMatch(/^[A-Za-z0-9]{10}$/);
      const [u] = await db.select().from(users).where(eq(users.id, res.id));
      expect(u).toMatchObject({ phone: `+2${p}`, isOwner: false });
      expect(await verifyPassword(res.password!, u!.passwordHash)).toBe(true);
      expect(await db.select().from(userRoles).where(eq(userRoles.userId, res.id))).toHaveLength(1);
      expect(await db.select().from(userSettings).where(eq(userSettings.userId, res.id))).toHaveLength(1);

      await expect(svc.create({ name: 'مستخدم آخر', login: p, roleIds: [] })).rejects.toMatchObject({ status: 409 });
    });
  });

  it('protects the last owner and owner-only actions', async () => {
    await withTenant(db, async () => {
      const a = await svc.create({ name: 'Owner A', login: `a3t-a-${run}`, password: 'secret-pass-1', roleIds: [ownerRoleId] });
      await expect(svc.setRoles(a.id, [secretaryRoleId])).rejects.toMatchObject({ status: 409 });
      await expect(getHooks('user').beforeDelete!([a.id], db)).rejects.toMatchObject({ status: 409 });

      const b = await svc.create({ name: 'Owner B', login: `a3t-b-${run}`, password: 'secret-pass-2', roleIds: [ownerRoleId] });
      const roles = await svc.setRoles(a.id, [secretaryRoleId]);
      expect(roles.roles.map((r) => r.key)).toEqual(['secretary']);
      const [ua] = await db.select().from(users).where(eq(users.id, a.id));
      expect(ua!.isOwner).toBe(false);

      const before = (await db.select().from(users).where(eq(users.id, b.id)))[0]!.tokenVersion;
      const pw = await svc.setPassword(b.id, undefined);
      expect(pw.password).toBeTruthy();
      const [ub] = await db.select().from(users).where(eq(users.id, b.id));
      expect(ub!.tokenVersion).toBe(before + 1);
    });

    const admin = { ...testOwner, isOwner: false, roles: ['admin'], perms: new Set(['users:manage']) };
    await withTenant(db, async () => {
      await expect(svc.create({ name: 'Xavier', login: `a3t-x-${run}`, roleIds: [ownerRoleId] })).rejects.toMatchObject({ status: 403 });
    }, admin);
  });

  it('user hook fills a password hash and normalizes the login and the name (people.ts normalizeStaffName)', async () => {
    const out = await getHooks('user').beforeCreate!({ name: '  Ahmed   Ali ', login: '  Ahmed.Ali ' }, db);
    expect(out['login']).toBe('ahmed.ali');
    expect(out['name']).toBe('Ahmed Ali');
    // a one-letter name is refused on every path (the engine, imports, POST /api/users)
    await expect(Promise.resolve(getHooks('user').beforeCreate!({ name: 'x', login: 'one-letter' }, db))).rejects.toMatchObject({ status: 422 });
    expect(String(out['passwordHash'])).toMatch(/^scrypt\$/);
  });

  it('reads/patches my settings and the center settings', async () => {
    const u = await withTenant(db, () => svc.create({ name: 'Prefs', login: `a3t-p-${run}`, password: 'secret-pass-3', roleIds: [] }));
    await withTenant(db, async () => {
      expect(await settings.getMine()).toEqual(DEFAULT_USER_SETTINGS);
      await settings.patchMine({ lang: 'en', listPrefs: { student: { columns: ['code', 'nameAr'] } } });
      const s = await settings.patchMine({ pageSize: 40, listPrefs: { group: { order: 'name asc' } } });
      expect(s).toMatchObject({ lang: 'en', pageSize: 40, listPrefs: { student: { columns: ['code', 'nameAr'] }, group: { order: 'name asc' } } });
      expect(await settings.getMine()).toEqual(s);

      // notificationPrefs + nav persist in their columns and merge like the shared mergeUserSettings
      const pin = { id: 'p1', url: '/m/student?q=x', label: 'طلاب', icon: 'graduation-cap', kind: 'filter' as const };
      await settings.patchMine({ notificationPrefs: { muted: ['money'] }, nav: { open: { students: true }, pins: [pin] } });
      const n = await settings.patchMine({ notificationPrefs: { desktop: true }, nav: { open: { finance: false } } });
      expect(n).toMatchObject({ notificationPrefs: { muted: ['money'], desktop: true }, nav: { open: { students: true, finance: false }, pins: [pin] } });
      expect(await settings.getMine()).toEqual(n);
      const [row] = await db.select().from(userSettings).where(eq(userSettings.userId, u.id));
      expect(row).toMatchObject({ notificationPrefs: n.notificationPrefs, nav: n.nav });
    }, { ...testOwner, id: u.id });

    await withTenant(db, async () => {
      const before = await settings.getCenter();
      expect(before.currency).toBe('EGP');
      const after = await settings.patchCenter({ graceDays: before.graceDays === 5 ? 6 : 5, receiptPrefix: 'RX' });
      expect(after.receiptPrefix).toBe('RX');
      const [seq] = await db.select().from(sequences).where(eq(sequences.code, 'receipt'));
      expect(seq!.prefix).toBe('RX');
      await settings.patchCenter({ graceDays: before.graceDays, receiptPrefix: before.receiptPrefix });
    });
  });
});
