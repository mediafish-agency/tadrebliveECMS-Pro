/**
 * A center's activity (@ecms/shared sales.ts; platform/activity/center-activity.ts; platform migration 0019; integration:
 * the console harness — a throw-away platform DB migrated with the real migrations — and throw-away center databases
 * `ecms_t_act…` migrated with the real tenant migrations, dropped afterwards):
 *  - the hourly job reads every ACTIVE center (a suspended one is skipped), one at a time: counts and the first
 *    student / group / attendance / payment; a center whose database fails (missing, or a statement held past the
 *    5 s statement_timeout by a lock) is counted failed and the others go on;
 *  - only counts and timestamps are stored; first_* keep their earliest value (rows deleted or re-marked later never
 *    move them), the metrics follow the data;
 *  - the console: GET API.platform.tenantActivity(id) (tenant:read; activation activated / late / waiting / inactive,
 *    hasStudents), the centers list's `activity` / `activation` fields and filters, the dashboard's activation over
 *    the last 30 days (null for a role that does not read the centers).
 * Skipped without the local Postgres.
 */
import { startConsole, type ConsoleHarness } from './console-harness.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import pg from 'pg';
import { API, type PlatformDashboardDto, type SearchResponse, type TenantActivityDto } from '@ecms/shared';
import { ACTIVITY_STATEMENT_TIMEOUT_MS, refreshAllActivity, refreshTenantActivity } from '../../src/platform/activity/center-activity.js';
import { migrateDb } from '../../src/db/migrator.js';
import { platformDb } from '../../src/db/platform-db.js';
import { tenantActivity, tenants } from '../../src/db/platform.schema.js';
import { tenantPools } from '../../src/db/tenant-pools.js';

const h: ConsoleHarness | null = await startConsole();
const RUN = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e3)}`;
const ADMIN_DB = 'ecms_platform';
const conn = (database: string) => ({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD, database });
const H = 3_600_000;
const NOW = new Date();
const at = (base: Date, hours: number) => new Date(base.getTime() + hours * H);
const created: string[] = [];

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

/** A registered center created at `createdAt`; with `db` its database exists (migrated), else it is missing. */
async function center(tag: string, createdAt: Date, o: { db?: boolean; status?: 'active' | 'suspended' | 'failed' } = {}) {
  const dbName = `ecms_t_act${RUN}${tag}`;
  if (o.db !== false) {
    await admin((c) => c.query(`CREATE DATABASE ${c.escapeIdentifier(dbName)}`));
    created.push(dbName);
    await migrateDb(dbName, 'tenant');
  }
  const [t] = await platformDb().insert(tenants).values({
    slug: `act${RUN}${tag}`, nameAr: `مركز النشاط ${tag}`, dbName, status: o.status ?? 'active', createdAt,
  }).returning();
  return t!;
}

/** Run statements on a center's own database, one after the other (a statement with params is one query). */
async function onCenter(dbName: string, ...statements: (string | [string, unknown[]])[]): Promise<void> {
  const c = new pg.Client(conn(dbName));
  c.on('error', () => undefined);
  await c.connect();
  try {
    for (const st of statements) await (typeof st === 'string' ? c.query(st) : c.query(st[0], st[1]));
  } finally {
    await c.end();
  }
}

/** One teacher's group with `students` students, a session taken at `takenAt` (null: none) and a payment at `paidAt`. */
async function seedCenter(dbName: string, base: Date, o: { students: number; takenAt: Date | null; paidAt: Date | null }) {
  await onCenter(dbName,
    `insert into grades (stage, level, name_ar) values ('secondary', 1, 'الصف الأول الثانوي')`,
    `insert into subjects (name_ar) values ('الرياضيات')`,
    `insert into teachers (name_ar) values ('أ. سامي')`,
    `insert into payment_plans (name_ar, type, amount) values ('اشتراك شهري', 'monthly', 300)`,
    [`insert into groups (code, name, subject_id, teacher_id, grade_id, start_date, default_plan_id, created_at)
      select 'G0001', 'مجموعة أ', s.id, t.id, g.id, current_date, p.id, $1::timestamptz from subjects s, teachers t, grades g, payment_plans p`, [at(base, 1)]],
    ...Array.from({ length: o.students }, (_, k): [string, unknown[]] =>
      [`insert into students (code, name_ar, created_at) values ($1, $2, $3)`, [`ST${String(k + 1).padStart(5, '0')}`, `طالب ${k + 1}`, at(base, 3 + k)]]));
  if (o.takenAt) {
    await onCenter(dbName,
      [`insert into class_sessions (group_id, date, start_time, end_time, state, attendance_taken_at) select id, current_date, '16:00', '17:30', 'done', $1 from groups`, [o.takenAt]],
      [`insert into attendance (session_id, student_id, group_id, session_date, status, updated_at)
        select cs.id, st.id, cs.group_id, cs.date, 'present', $1 from class_sessions cs, students st`, [o.takenAt]]);
  }
  if (o.paidAt) {
    await onCenter(dbName, [`insert into payments (receipt_no, student_id, amount, unallocated_amount, created_at) select 'RC000001', id, 300, 300, $1 from students order by id limit 1`, [o.paidAt]]);
  }
}

const rowOf = async (tenantId: number) => (await platformDb().select().from(tenantActivity).where(eq(tenantActivity.tenantId, tenantId)))[0] ?? null;

describe.skipIf(!h)('center activity (integration)', () => {
  const T0 = at(NOW, -5 * 24); // five days ago: every window here is over
  let busy: Awaited<ReturnType<typeof center>>;
  let late: Awaited<ReturnType<typeof center>>;
  let empty: Awaited<ReturnType<typeof center>>;
  let fresh: Awaited<ReturnType<typeof center>>;
  let suspended: Awaited<ReturnType<typeof center>>;
  let missing: Awaited<ReturnType<typeof center>>;
  let old: Awaited<ReturnType<typeof center>>;

  beforeAll(async () => {
    busy = await center('busy', T0);
    await seedCenter(busy.dbName, T0, { students: 2, takenAt: at(T0, 30), paidAt: at(T0, 50) });
    late = await center('late', T0);
    await seedCenter(late.dbName, T0, { students: 1, takenAt: at(T0, 100), paidAt: null });
    empty = await center('empty', T0);
    fresh = await center('fresh', at(NOW, -2));
    suspended = await center('susp', T0, { status: 'suspended' });
    await seedCenter(suspended.dbName, T0, { students: 1, takenAt: at(T0, 5), paidAt: null });
    missing = await center('gone', T0, { db: false });
    old = await center('old', at(NOW, -40 * 24));
    await seedCenter(old.dbName, at(NOW, -40 * 24), { students: 1, takenAt: at(NOW, -40 * 24 + 3), paidAt: null });
  }, 180_000);

  afterAll(async () => {
    for (const db of created) await tenantPools().evictNow(db).catch(() => undefined);
    await h?.close();
    await admin(async (c) => {
      for (const db of created) await c.query(`DROP DATABASE IF EXISTS ${c.escapeIdentifier(db)} WITH (FORCE)`).catch(() => undefined);
    });
  }, 120_000);

  it('the job reads every active center once; a missing database fails alone; a suspended center is skipped', async () => {
    const r = await refreshAllActivity(platformDb(), NOW);
    // the console harness's own centers are none: these seven, of which six active (one without a database)
    expect(r).toEqual({ checked: 6, updated: 5, failed: 1 });
    expect(await rowOf(missing.id)).toBeNull();
    expect(await rowOf(suspended.id)).toBeNull();

    const b = await rowOf(busy.id);
    expect(b).toMatchObject({
      metrics: { students: 2, groups: 1, sessionsTaken: 1, attendanceMarks: 2, payments: 1 },
      firstStudentAt: at(T0, 3), firstGroupAt: at(T0, 1), firstAttendanceAt: at(T0, 30), firstPaymentAt: at(T0, 50),
    });
    expect(b!.computedAt.getTime()).toBe(NOW.getTime());
    // counts and timestamps only: no name, phone or code of the center's data
    expect(Object.keys(b!.metrics).sort()).toEqual(['attendanceMarks', 'groups', 'payments', 'sessionsTaken', 'students']);
    expect(JSON.stringify(b)).not.toMatch(/طالب|ST000|RC000/);
    expect(await rowOf(empty.id)).toMatchObject({
      metrics: { students: 0, groups: 0, sessionsTaken: 0, attendanceMarks: 0, payments: 0 },
      firstStudentAt: null, firstGroupAt: null, firstAttendanceAt: null, firstPaymentAt: null,
    });
  });

  it('first_* keep their earliest value; the metrics follow the data', async () => {
    // the first student leaves, the sheet is saved again later, a check-in rewrites a mark
    await onCenter(busy.dbName, `delete from payments`, `delete from attendance where student_id = (select id from students where code = 'ST00001')`,
      `delete from students where code = 'ST00001'`);
    await onCenter(busy.dbName, [`update class_sessions set attendance_taken_at = $1`, [at(NOW, -1)]], [`update attendance set updated_at = $1`, [at(NOW, -1)]]);
    const later = at(NOW, 1);
    expect(await refreshTenantActivity(busy, platformDb(), later)).toBe(true);
    const b = await rowOf(busy.id);
    expect(b).toMatchObject({
      metrics: { students: 1, groups: 1, sessionsTaken: 1, attendanceMarks: 1, payments: 0 },
      firstStudentAt: at(T0, 3), firstAttendanceAt: at(T0, 30), firstPaymentAt: at(T0, 50), computedAt: later,
    });
  });

  it('a center whose read is held past the statement timeout fails alone; the next run reads it', async () => {
    const locker = new pg.Client(conn(late.dbName));
    locker.on('error', () => undefined);
    await locker.connect();
    try {
      await locker.query('begin');
      await locker.query('lock table students in access exclusive mode');
      const started = Date.now();
      const r = await refreshAllActivity(platformDb(), NOW);
      expect(r).toEqual({ checked: 6, updated: 4, failed: 2 });
      expect(Date.now() - started).toBeLessThan(ACTIVITY_STATEMENT_TIMEOUT_MS + 8_000);
    } finally {
      await locker.query('rollback').catch(() => undefined);
      await locker.end();
    }
    expect((await refreshAllActivity(platformDb(), NOW)).failed).toBe(1); // only the missing database now
  }, 30_000);

  it('GET API.platform.tenantActivity(id): the card — counts, first dates, activation, hasStudents (tenant:read)', async () => {
    const card = async (id: number, role: keyof ConsoleHarness['staff'] = 'sales') => h!.call<TenantActivityDto>('GET', API.platform.tenantActivity(id), { token: h!.staff[role].token });
    const b = await card(busy.id);
    expect(b.status).toBe(200);
    expect(b.body).toMatchObject({
      tenantId: busy.id, createdAt: T0.toISOString(), windowHours: 72, activation: 'activated', activated: true, hasStudents: true,
      metrics: { students: 1, groups: 1, sessionsTaken: 1, attendanceMarks: 1, payments: 0 },
      firstStudentAt: at(T0, 3).toISOString(), firstGroupAt: at(T0, 1).toISOString(), firstAttendanceAt: at(T0, 30).toISOString(),
      firstPaymentAt: at(T0, 50).toISOString(),
    });
    expect((await card(late.id)).body).toMatchObject({ activation: 'late', activated: false, hasStudents: true });
    expect((await card(empty.id)).body).toMatchObject({ activation: 'inactive', activated: false, hasStudents: false });
    expect((await card(fresh.id)).body).toMatchObject({ activation: 'waiting', activated: false, hasStudents: false });
    // never read (suspended): no metrics, no activation
    expect((await card(suspended.id)).body).toMatchObject({ computedAt: null, metrics: null, activation: null, activated: false, hasStudents: false });
    expect((await card(999_999)).status).toBe(404);
    expect((await card(busy.id, 'content')).status).toBe(403);
    expect((await card(busy.id, 'accounting')).status).toBe(200);
  });

  it('the centers list: «students · groups · sessions» and the activation badge; filters on it', async () => {
    const search = (body: Record<string, unknown>) => h!.call<SearchResponse>('POST', API.search('tenant'), { token: h!.staff.sales.token, body });
    const ids = [busy.id, late.id, empty.id, fresh.id, suspended.id, old.id];
    const r = await search({ domain: [['id', 'in', ids]], fields: ['slug', 'activity', 'activation'], limit: 20 });
    expect(r.status).toBe(200);
    const byId = new Map(r.body.records.map((x) => [x.id, x]));
    expect(byId.get(busy.id)).toMatchObject({ activity: '1 · 1 · 1', activation: 'activated' });
    expect(byId.get(late.id)).toMatchObject({ activity: '1 · 1 · 1', activation: 'late' });
    expect(byId.get(empty.id)).toMatchObject({ activity: '0 · 0 · 0', activation: 'inactive' });
    expect(byId.get(fresh.id)).toMatchObject({ activity: '0 · 0 · 0', activation: 'waiting' });
    expect(byId.get(suspended.id)).toMatchObject({ activity: null, activation: null });
    const activated = await search({ domain: [['id', 'in', ids], ['activation', '=', 'activated']], fields: ['slug'] });
    expect(activated.body.records.map((x) => x.id).sort()).toEqual([busy.id, old.id].sort());
    const notStarted = await search({ domain: [['id', 'in', ids], ['activation', '=', 'inactive']], fields: ['slug'] });
    expect(notStarted.body.records.map((x) => x.id)).toEqual([empty.id]);
  });

  it('the dashboard: activation of the centers created in the last 30 days (window over), the younger ones waiting', async () => {
    const dash = async (role: keyof ConsoleHarness['staff']) => (await h!.call<PlatformDashboardDto>('GET', API.platform.dashboard, { token: h!.staff[role].token })).body;
    // busy (activated), late, empty and the missing one count (the suspended one too: never read, not activated);
    // fresh is waiting; old is older than 30 days
    const d = await dash('sales');
    expect(d.activation).toEqual({ days: 30, windowHours: 72, centers: 5, activated: 1, waiting: 1, rate: 20 });
    expect((await dash('content')).activation).toBeNull();
    expect((await dash('accounting')).activation).toMatchObject({ centers: 5, activated: 1 });
  });
});
