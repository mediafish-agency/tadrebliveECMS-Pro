/**
 * «ابدأ مركزك خطوة بخطوة» (OnboardingController + onboarding.service.ts) against a throw-away platform database
 * (test/platform/platform-test-db.ts: tenants and their subscriptions) and a throw-away center database (`ecms_t_onb…`,
 * migrated and seeded like a new center), both dropped afterwards:
 *  - who gets it: a self-serve center and a console center on a trial do; a founding center and a center without a
 *    subscription do not (`established`, their database never read);
 *  - each step from the center's own data: the logo, a teacher, a session, a student, the cards printed, an attendance
 *    mark, a payment that is not voided; the group the steps open (the most members, else the newest);
 *  - the owner only (403 owner_only); «إخفاء القائمة» for good; the cards step needs student:read;
 *  - completion is kept: deleting data afterwards never brings the card back.
 */
import { TEST_PLATFORM_DB, createTestPlatformDb, dropTestPlatformDb } from '../platform/platform-test-db.js';
import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { drizzle } from 'drizzle-orm/node-postgres';
import { eq, sql } from 'drizzle-orm';
import { SEEDED_ROLES, type OnboardingState } from '@ecms/shared';
import { runWithContext, type AuthUser, type ReqCtx } from '../../src/core/tenancy/tenant-context.js';
import { migrateDb } from '../../src/db/migrator.js';
import { pg } from '../../src/db/pg.js';
import { platformDb } from '../../src/db/platform-db.js';
import { saasPlans, saasSubscriptions, tenants } from '../../src/db/platform.schema.js';
import * as tenantSchema from '../../src/db/tenant.schema.js';
import type { TenantDb, TenantRecord } from '../../src/db/types.js';
import { OnboardingController } from '../../src/modules/onboarding/onboarding.controller.js';
import { seedTenant } from '../../src/platform/tenant-seed.js';

const conn = { host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD };
const CENTER_DB = `ecms_t_onb${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;

const up = await createTestPlatformDb();
let pool: pg.Pool | null = null;
let db: TenantDb;
if (up) {
  const admin = new pg.Client({ ...conn, database: TEST_PLATFORM_DB });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${admin.escapeIdentifier(CENTER_DB)}`);
  await admin.end();
  await migrateDb(CENTER_DB, 'tenant');
  pool = new pg.Pool({ ...conn, database: CENTER_DB, max: 2 });
  db = drizzle({ client: pool, schema: tenantSchema, casing: 'snake_case' });
  await seedTenant(db, { nameAr: 'مركز البداية', nameEn: null, owner: { name: 'المالك', phone: '+201000000777', passwordHash: 'x' } });
}

const ctl = new OnboardingController();
const owner: AuthUser = { id: 1, name: 'المالك', kind: 'tenant', isOwner: true, roles: ['owner'], perms: new Set(['*']), teacherId: null, tokenVersion: 0 };
const roleUser = (role: string, id: number): AuthUser =>
  ({ id, name: role, kind: 'tenant', isOwner: false, roles: [role], perms: new Set(SEEDED_ROLES.find((r) => r.key === role)!.permissions), teacherId: null, tokenVersion: 0 });

/** Run `fn` as `user` on the test center, which the platform knows as `tenant`. */
function asUser<T>(tenant: TenantRecord, user: AuthUser, fn: () => Promise<T>): Promise<T> {
  const c: ReqCtx = { kind: 'tenant', tenant, db, platformDb: platformDb(), user, lang: 'ar', host: `${tenant.slug}.ecms.localhost` };
  return runWithContext(c, fn);
}

/** A tenants row (+ a subscription on `plan`, unless null) that points at the test center database. */
async function center(tag: string, source: 'signup' | 'console', plan: 'standard' | 'founding' | null): Promise<TenantRecord> {
  const [t] = await platformDb().insert(tenants).values({
    slug: `onb${tag}${Date.now().toString(36)}`, nameAr: 'مركز', dbName: `${CENTER_DB}_${tag}`, status: 'active', source,
  }).returning();
  if (plan) {
    const [p] = await platformDb().select({ id: saasPlans.id }).from(saasPlans).where(eq(saasPlans.code, plan));
    await platformDb().insert(saasSubscriptions).values({ tenantId: t!.id, planId: p!.id, billingMode: plan === 'founding' ? 'free' : 'invoice', state: plan === 'founding' ? 'active' : 'trialing' });
  }
  return t!;
}

const doneKeys = (s: OnboardingState) => s.steps.filter((x) => x.done).map((x) => x.key);
const failure = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    const ex = e as { getStatus?: () => number; getResponse?: () => { code?: string } };
    return { status: ex.getStatus?.(), code: ex.getResponse?.()?.code };
  }
  throw new Error('expected a failure');
};

describe.skipIf(!up)('onboarding checklist «ابدأ مركزك في خمس خطوات» (integration)', () => {
  let selfServe: TenantRecord;

  beforeAll(async () => {
    selfServe = await center('s', 'signup', 'standard');
  });

  afterAll(async () => {
    await pool?.end();
    const admin = new pg.Client({ ...conn, database: TEST_PLATFORM_DB });
    await admin.connect();
    await admin.query(`DROP DATABASE IF EXISTS ${admin.escapeIdentifier(CENTER_DB)} WITH (FORCE)`).finally(() => admin.end());
    await dropTestPlatformDb();
  }, 60_000);

  it('a new self-serve center: visible, nothing done, no group yet', async () => {
    const s = await asUser(selfServe, owner, () => ctl.state());
    expect(s).toEqual({
      visible: true, hiddenBy: null, groupId: null,
      steps: ['logo', 'teacher', 'group', 'students', 'cards', 'attendance', 'payment'].map((key) => ({ key, done: false })),
    });
  });

  it('who gets it: a console trial does; a founding center and one without a subscription are established', async () => {
    expect((await asUser(await center('t', 'console', 'standard'), owner, () => ctl.state())).visible).toBe(true);
    expect(await asUser(await center('f', 'console', 'founding'), owner, () => ctl.state())).toMatchObject({ visible: false, hiddenBy: 'established' });
    expect(await asUser(await center('n', 'console', null), owner, () => ctl.state())).toMatchObject({ visible: false, hiddenBy: 'established' });
    // a self-serve center an admin later moved to the founding plan still is a new center
    const gifted = await center('g', 'signup', 'founding');
    expect((await asUser(gifted, owner, () => ctl.state())).visible).toBe(true);
  });

  it('the owner only: anyone else gets 403 owner_only (reading and hiding alike)', async () => {
    const admin = roleUser('admin', 9001);
    expect(await failure(asUser(selfServe, admin, () => ctl.state()))).toEqual({ status: 403, code: 'owner_only' });
    expect(await failure(asUser(selfServe, admin, () => ctl.dismiss()))).toEqual({ status: 403, code: 'owner_only' });
  });

  it('each step follows the center\'s data; the group the steps open has the most members', async () => {
    await db.execute(sql`update center_settings set logo_url = '/api/public/center-logo?v=abc' where id = 1`);
    expect(doneKeys(await asUser(selfServe, owner, () => ctl.state()))).toEqual(['logo']);

    const [st] = (await db.execute(sql`insert into students (code, name_ar) values ('ST-ONB-1', 'طالب أول') returning id`)).rows as { id: number }[];
    expect(doneKeys(await asUser(selfServe, owner, () => ctl.state()))).toEqual(['logo', 'students']);

    // two groups (no sessions yet): the newest is the one to open, until the other has members
    const [subject] = (await db.execute(sql`insert into subjects (name_ar) values ('الرياضيات') returning id`)).rows as { id: number }[];
    const [teacher] = (await db.execute(sql`insert into teachers (name_ar) values ('أ. أحمد') returning id`)).rows as { id: number }[];
    const [grade] = (await db.execute(sql`select id from grades order by id limit 1`)).rows as { id: number }[];
    const [plan] = (await db.execute(sql`select id from payment_plans order by id limit 1`)).rows as { id: number }[];
    const group = async (code: string) => ((await db.execute(sql`
      insert into groups (code, name, subject_id, teacher_id, grade_id, start_date, default_plan_id)
      values (${code}, ${`مجموعة ${code}`}, ${subject!.id}, ${teacher!.id}, ${grade!.id}, current_date, ${plan!.id}) returning id`)).rows[0] as { id: number }).id;
    const g1 = await group('G-ONB-1');
    const g2 = await group('G-ONB-2');
    expect((await asUser(selfServe, owner, () => ctl.state())).groupId).toBe(g2);
    await db.execute(sql`insert into enrollments (student_id, group_id) values (${st!.id}, ${g1})`);
    let s = await asUser(selfServe, owner, () => ctl.state());
    expect(s.groupId).toBe(g1);
    expect(doneKeys(s)).toEqual(['logo', 'teacher', 'students']);

    const [session] = (await db.execute(sql`
      insert into class_sessions (group_id, date, start_time, end_time) values (${g1}, current_date, '16:00', '18:00') returning id`)).rows as { id: number }[];
    expect(doneKeys(await asUser(selfServe, owner, () => ctl.state()))).toEqual(['logo', 'teacher', 'group', 'students']);

    // «طباعة» on the cards page: any user who may print cards (student:read, the route's @Can — route-inventory.snap.txt)
    await asUser(selfServe, roleUser('secretary', 9003), () => ctl.cardsPrinted());
    const printedAt = ((await db.execute(sql`select extra #>> '{onboarding,cardsPrintedAt}' as at from center_settings`)).rows[0] as { at: string }).at;
    expect(printedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    await asUser(selfServe, owner, () => ctl.cardsPrinted()); // later prints keep the first time
    expect(((await db.execute(sql`select extra #>> '{onboarding,cardsPrintedAt}' as at from center_settings`)).rows[0] as { at: string }).at).toBe(printedAt);
    s = await asUser(selfServe, owner, () => ctl.state());
    expect(doneKeys(s)).toEqual(['logo', 'teacher', 'group', 'students', 'cards']);
    expect(s.visible).toBe(true);

    await db.execute(sql`insert into attendance (session_id, student_id, group_id, session_date, status) values (${session!.id}, ${st!.id}, ${g1}, current_date, 'present')`);
    expect(doneKeys(await asUser(selfServe, owner, () => ctl.state()))).toEqual(['logo', 'teacher', 'group', 'students', 'cards', 'attendance']);
    // a voided payment does not count; the first one that stands completes the list: hidden, and for good
    await db.execute(sql`insert into payments (receipt_no, student_id, amount, state) values ('R-ONB-1', ${st!.id}, 100, 'void')`);
    expect((await asUser(selfServe, owner, () => ctl.state())).visible).toBe(true);
    await db.execute(sql`insert into payments (receipt_no, student_id, amount) values ('R-ONB-2', ${st!.id}, 100)`);
    s = await asUser(selfServe, owner, () => ctl.state());
    expect(s).toMatchObject({ visible: false, hiddenBy: 'complete' });
    expect(doneKeys(s)).toHaveLength(7);
    await db.execute(sql`delete from attendance`);
    await db.execute(sql`update center_settings set logo_url = null where id = 1`);
    s = await asUser(selfServe, owner, () => ctl.state());
    expect(s).toMatchObject({ visible: false, hiddenBy: 'complete' });
    expect(doneKeys(s)).toEqual(['teacher', 'group', 'students', 'cards', 'payment']);
  });

  it('«إخفاء القائمة»: hidden for good, who and when kept; other center settings untouched', async () => {
    await db.execute(sql`update center_settings set extra = extra #- '{onboarding,completedAt}', receipt_footer = 'شكرًا' where id = 1`);
    expect((await asUser(selfServe, owner, () => ctl.state())).visible).toBe(true);
    const s = await asUser(selfServe, owner, () => ctl.dismiss());
    expect(s).toMatchObject({ visible: false, hiddenBy: 'dismissed' });
    const row = (await db.execute(sql`select extra -> 'onboarding' as o, receipt_footer as f from center_settings`)).rows[0] as { o: Record<string, unknown>; f: string };
    expect(row.o).toMatchObject({ dismissedBy: 1, dismissedAt: expect.stringMatching(/^\d{4}-/), cardsPrintedAt: expect.any(String) });
    expect(row.f).toBe('شكرًا');
    // a second «إخفاء» keeps the first time
    await asUser(selfServe, owner, () => ctl.dismiss());
    expect(((await db.execute(sql`select extra -> 'onboarding' as o from center_settings`)).rows[0] as { o: Record<string, unknown> }).o['dismissedAt']).toBe(row.o['dismissedAt']);
    expect((await asUser(selfServe, owner, () => ctl.state())).hiddenBy).toBe('dismissed');
  });
});
