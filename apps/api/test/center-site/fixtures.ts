/**
 * Shared set-up of A5's center-site integration specs (real local Postgres, docker :5433): THROW-AWAY databases with
 * the `a5` prefix — a platform database `ecms_platform_a5_<run>` (PLATFORM_DB points at it before anything reads env())
 * and one or more center databases `ecms_t_a5<run><n>`, migrated with the real migrations — a registered center
 * (tenants + tenant_domains rows), the seeded roles, users of each role, master data (grades, subjects, plans),
 * request contexts and a fake ecms-site that records the purges. Everything is dropped by end().
 * Import `../cms/cms-test-env.js` FIRST in the spec, then this module. ECMS_SITE_TEST_DB_TAG (e.g. `seob`) names the throw-away
 * databases `ecms_platform_<tag>_<run>` / `ecms_t_<tag>_<run><n>` instead (a parallel worktree's own names).
 */
import '../cms/cms-test-env.js';
import { drizzle } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import { SEEDED_ROLES } from '@ecms/shared';
import { runWithContext, type AuthUser, type ReqCtx } from '../../src/core/tenancy/tenant-context.js';
import { latestSchemaVersion, migrateDb } from '../../src/db/migrator.js';
import { closePlatformDb } from '../../src/db/platform-db.js';
import * as platformSchema from '../../src/db/platform.schema.js';
import * as tenantSchema from '../../src/db/tenant.schema.js';
import type { PlatformDb, TenantDb, TenantRecord } from '../../src/db/types.js';
import { pgArray } from '../../src/modules/billing/sql.js';

const ADMIN_DB = process.env.PLATFORM_DB ?? 'ecms_platform';
export const RUN = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const TAG = /^[a-z0-9]{1,12}$/.test(process.env['ECMS_SITE_TEST_DB_TAG'] ?? '') ? process.env['ECMS_SITE_TEST_DB_TAG']! : null;
export const PLATFORM_TEST_DB = `ecms_platform_${TAG ?? 'a5'}_${RUN}`;
process.env.PLATFORM_DB = PLATFORM_TEST_DB;

const conn = (database: string) => ({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD, database });

async function admin<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ ...conn(ADMIN_DB), connectionTimeoutMillis: 2000 });
  c.on('error', () => undefined);
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end().catch(() => undefined);
  }
}

async function dropDb(name: string): Promise<void> {
  await admin(async (c) => {
    for (let attempt = 1; ; attempt++) {
      try {
        await c.query(`DROP DATABASE IF EXISTS ${c.escapeIdentifier(name)} WITH (FORCE)`);
        return;
      } catch (e) {
        if ((e as { code?: string }).code !== '42501' || attempt >= 10) throw e;
        await new Promise((r) => setTimeout(r, 300 * attempt));
      }
    }
  });
}

export interface TestUser {
  id: number;
  actor: AuthUser;
}

export interface Center {
  tenant: TenantRecord;
  db: TenantDb;
  pool: pg.Pool;
  users: Record<'owner' | 'admin' | 'secretary' | 'teacher' | 'webTeacher' | 'accountant', TestUser>;
  teacherId: number;
  gradeIds: number[];
  subjectIds: number[];
  planIds: { monthly: number; perSession: number; installments: number };
}

export interface SiteTestEnv {
  up: boolean;
  platform: PlatformDb;
  platformPool: pg.Pool;
  centers: Center[];
  end(): Promise<void>;
}

let seq = 0;

async function mkUser(db: TenantDb, roles: string[], teacherId: number | null = null): Promise<TestUser> {
  const login = `a5-${RUN}-${++seq}`;
  const owner = roles.includes('owner');
  const r = await db.execute(sql`
    insert into users (name, login, password_hash, is_owner, teacher_id, active) values (${login}, ${login}, 'x', ${owner}, ${teacherId}::int, true) returning id`);
  const id = (r.rows[0] as { id: number }).id;
  if (roles.length) await db.execute(sql`insert into user_roles (user_id, role_id) select ${id}, id from roles where key = any(${pgArray(roles)}::text[])`);
  const perms = new Set<string>();
  const roleRows = await db.execute(sql`select permissions from roles where key = any(${pgArray(roles)}::text[])`);
  for (const row of roleRows.rows as { permissions: string[] }[]) for (const p of row.permissions) perms.add(p);
  if (owner) perms.add('*');
  return { id, actor: { id, name: login, kind: 'tenant', isOwner: owner, roles, perms, teacherId, tokenVersion: 0 } };
}

async function mkCenter(platform: PlatformDb, n: number): Promise<Center> {
  const dbName = TAG ? `ecms_t_${TAG}_${RUN}${n}` : `ecms_t_a5${RUN}${n}`;
  await admin((c) => c.query(`CREATE DATABASE ${c.escapeIdentifier(dbName)}`));
  await migrateDb(dbName, 'tenant');
  const pool = new pg.Pool({ ...conn(dbName), max: 4 });
  const db = drizzle({ client: pool, schema: tenantSchema, casing: 'snake_case' }) as TenantDb;
  const slug = `a5c${RUN}${n}`;
  const [tenant] = await platform.insert(platformSchema.tenants).values({
    slug, nameAr: `مركز النور ${n}`, nameEn: `Al Nour ${n}`, status: 'active', dbName, schemaVersion: latestSchemaVersion('tenant'), access: 'full',
  }).returning();
  await platform.insert(platformSchema.tenantDomains).values([
    { tenantId: tenant!.id, domain: `${slug}.ecms.localhost`, kind: 'subdomain', isPrimary: true, verifiedAt: new Date() },
    { tenantId: tenant!.id, domain: `www.${slug}.test`, kind: 'custom', isPrimary: false, verifiedAt: new Date() },
    { tenantId: tenant!.id, domain: `pending.${slug}.test`, kind: 'custom', isPrimary: false, verifyToken: 'abc' },
  ]);

  await db.execute(sql`insert into center_settings (id, name_ar, name_en, phone, whatsapp, address) values (1, ${`مركز النور ${n}`}, ${`Al Nour ${n}`}, '0223456789', '01012345678', 'شارع النصر، المعادي') on conflict do nothing`);
  await db.execute(sql`insert into sequences (code, prefix, padding, next_value, reset) values ('student','ST',5,1,'never'),('group','G',4,1,'never'),('receipt','RC',6,1,'yearly'),('teacher','T',3,1,'never') on conflict do nothing`);
  for (const r of SEEDED_ROLES) {
    await db.execute(sql`insert into roles (key, name_ar, name_en, permissions, is_system) values (${r.key}, ${r.nameAr}, ${r.nameEn}, ${pgArray(r.permissions)}::text[], true) on conflict (key) do nothing`);
  }
  await db.execute(sql`insert into roles (key, name_ar, name_en, permissions, is_system) values ('webeditor', 'محرر الموقع', 'Web editor', ${pgArray(['site:edit', 'site:publish', 'site-inquiry:read'])}::text[], false) on conflict (key) do nothing`);
  const gradeIds = ((await db.execute(sql`
    insert into grades (stage, level, name_ar, short_ar, name_en, sequence) values
      ('secondary', 1, 'الصف الأول الثانوي', 'الأول الثانوي', 'Secondary 1', 31), ('secondary', 3, 'الصف الثالث الثانوي', 'الثالث الثانوي', 'Secondary 3', 33)
    returning id`)).rows as { id: number }[]).map((r) => r.id);
  const subjectIds = ((await db.execute(sql`insert into subjects (name_ar, name_en) values ('الرياضيات', 'Mathematics'), ('الفيزياء', 'Physics') returning id`)).rows as { id: number }[]).map((r) => r.id);
  const plans = (await db.execute(sql`
    insert into payment_plans (name_ar, name_en, type, amount, installments_count) values
      ('اشتراك شهري', 'Monthly', 'monthly', 300, 1), ('بالحصة', 'Per session', 'per_session', 80, 1), ('تقسيط على 3 دفعات', '3 installments', 'installments', 2700, 3)
    returning id`)).rows as { id: number }[];
  const teacherId = ((await db.execute(sql`
    insert into teachers (code, title, name_ar, name_en, phone, whatsapp, share_type, share_value, notes)
    values ('T001', 'mr', 'أحمد سمير', 'Ahmed Samir', '01099998888', '01099998888', 'percent', 40, 'ملاحظة داخلية سرية')
    returning id`)).rows[0] as { id: number }).id;

  const users = {
    owner: await mkUser(db, ['owner']),
    admin: await mkUser(db, ['admin']),
    secretary: await mkUser(db, ['secretary']),
    teacher: await mkUser(db, ['teacher'], teacherId),
    webTeacher: await mkUser(db, ['teacher', 'webeditor'], teacherId),
    accountant: await mkUser(db, ['accountant']),
  };
  return {
    tenant: tenant!, db, pool, users, teacherId, gradeIds, subjectIds,
    planIds: { monthly: plans[0]!.id, perSession: plans[1]!.id, installments: plans[2]!.id },
  };
}

/** Create the platform database and `centers` center databases (false `up` when the local Postgres is not reachable). */
export async function openSiteTestEnv(centers = 1): Promise<SiteTestEnv> {
  const reachable = await admin(async () => true).catch(() => false);
  const platformPool = new pg.Pool({ ...conn(PLATFORM_TEST_DB), max: 6 });
  const platform = drizzle({ client: platformPool, schema: platformSchema, casing: 'snake_case' }) as PlatformDb;
  const env: SiteTestEnv = { up: false, platform, platformPool, centers: [], end: async () => { await platformPool.end().catch(() => undefined); } };
  if (!reachable) return env;
  await admin((c) => c.query(`CREATE DATABASE ${c.escapeIdentifier(PLATFORM_TEST_DB)}`));
  await migrateDb(PLATFORM_TEST_DB, 'platform');
  for (let n = 1; n <= centers; n++) env.centers.push(await mkCenter(platform, n));
  env.up = true;
  env.end = async () => {
    for (const c of env.centers) await c.pool.end().catch(() => undefined);
    await platformPool.end().catch(() => undefined);
    await closePlatformDb();
    for (const c of env.centers) await dropDb(c.tenant.dbName);
    await dropDb(PLATFORM_TEST_DB);
  };
  return env;
}

/** A center request context (the tenancy middleware's), as `user` (none: a public request). */
export function centerCtx(env: SiteTestEnv, center: Center, user?: AuthUser, ip?: string): ReqCtx {
  return { kind: 'tenant', tenant: center.tenant, db: center.db, platformDb: env.platform, lang: 'ar', host: `${center.tenant.slug}.ecms.localhost`, user, ip };
}

/** Run `fn` in `center`'s request context as `user`. */
export function asUser<T>(env: SiteTestEnv, center: Center, user: TestUser | null, fn: () => Promise<T>): Promise<T> {
  return runWithContext(centerCtx(env, center, user?.actor), fn);
}

/** Status + API error code (+ details) of a rejected call. */
export async function failure(p: Promise<unknown> | (() => Promise<unknown>)): Promise<{ status?: number; code?: string; details?: Record<string, unknown> }> {
  try {
    await (typeof p === 'function' ? p() : p);
  } catch (e) {
    const ex = e as { getStatus?: () => number; getResponse?: () => { code?: string; details?: Record<string, unknown> } };
    return { status: ex.getStatus?.(), code: ex.getResponse?.()?.code, details: ex.getResponse?.()?.details };
  }
  throw new Error('expected a failure');
}

/** A group of the center (defaults: Mathematics, Secondary 3, the monthly plan, capacity 10, two weekly slots in room 1). */
export async function mkGroup(c: Center, o: { name?: string; capacity?: number; state?: string; planId?: number; subjectIdx?: number; startDate?: string } = {}): Promise<number> {
  const room = ((await c.db.execute(sql`insert into rooms (name, capacity) values (${`قاعة سرية ${RUN} ${++seq}`}, 30) returning id`)).rows[0] as { id: number }).id;
  const schedule = JSON.stringify([{ day: 6, start: '16:00', end: '18:00', roomId: room }, { day: 1, start: '16:00', end: '18:00', roomId: room }]);
  const r = await c.db.execute(sql`
    insert into groups (code, name, subject_id, teacher_id, grade_id, room_id, capacity, audience, schedule, start_date, default_plan_id, state, notes)
    values (${`G${RUN}${++seq}`}, ${o.name ?? `مجموعة داخلية ${seq}`}, ${c.subjectIds[o.subjectIdx ?? 0]}, ${c.teacherId}, ${c.gradeIds[1]}, ${room}, ${o.capacity ?? 10}, 'mixed',
      ${schedule}::jsonb, ${o.startDate ?? '2026-11-01'}, ${o.planId ?? c.planIds.monthly}, ${o.state ?? 'active'}, 'ملاحظة المجموعة السرية')
    returning id`);
  return (r.rows[0] as { id: number }).id;
}

/** `n` students actively enrolled in `groupId` (straight in SQL). */
export async function enrollN(c: Center, groupId: number, n: number): Promise<void> {
  for (let i = 0; i < n; i++) {
    const s = ((await c.db.execute(sql`insert into students (code, name_ar, phone, guardian_phone) values (${`S${RUN}${++seq}`}, ${`طالب ${seq}`}, '01155556666', '01266667777') returning id`)).rows[0] as { id: number }).id;
    await c.db.execute(sql`insert into enrollments (student_id, group_id, state) values (${s}, ${groupId}, 'active')`);
  }
}
