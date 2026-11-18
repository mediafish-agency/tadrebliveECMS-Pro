/**
 * LMS integration against a real tenant DB and the in-process fake LMS (fake-lms.ts). ONE file on purpose:
 * lms_settings is a singleton every spec on the database shares, and vitest runs files in parallel. The integration is
 * switched off again in afterAll.
 *
 * Part 1 — REST (lms.controller.ts): access, settings (write-only secret, 503 without the server key, production
 * confirmation, instance check), connection test, catalog, mappings, student account and lookup, retry / skip.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { SEEDED_ROLES, cairoToday, firstOfMonth, shiftMonth } from '@ecms/shared';
import type { TenantConn, TenantRecord } from '../../src/db/types.js';
import { lockStudents } from '../../src/modules/billing/ledger.js';
import { MonthlyBillingJob, registerDailyCenterHook } from '../../src/modules/billing/monthly-billing.job.js';
import { collectPayment, voidPayment } from '../../src/modules/billing/payments.js';
import { closeBillingAfter, closeEnrollmentPlans, createStudentPlan, ensureMonthlyCharges, refreshMonthlyCharges, releaseEnrollmentBilling } from '../../src/modules/billing/plans.js';
import { enrollStudents } from '../../src/modules/groups/enrollment.js';
import { lmsDaily } from '../../src/modules/lms/lms-daily.js';
import { reconcileQueued } from '../../src/modules/lms/lms-reconcile.js';
import { loadSettings } from '../../src/modules/lms/lms-settings.js';
import { restrictLmsNotificationsForTests } from '../../src/modules/lms/lms-notify.js';
import { hasLmsWork, lmsDailyHook } from '../../src/modules/lms/lms-sync.job.js';
import { noteEnabled } from '../../src/modules/lms/lms-runtime.js';
import { WAKE_DEBOUNCE_MS, lmsWake, registerLmsDrainer, resetLmsWakeForTests, scheduledWakeAt, setLmsWakeEnabled } from '../../src/modules/lms/lms-wake.js';
import { NO_PROGRESS_MIN_MS, drainCenter, type DrainOptions } from '../../src/modules/lms/lms-worker.js';
import { EngineService } from '../../src/registry/engine.service.js';
import { createSecretBox, setSecretBoxForTests } from '../../src/core/crypto/secret-box.js';
import { testOwner } from '../helpers/tenant-ctx.js';
import { LmsController } from '../../src/modules/lms/lms.controller.js';
import { SettingsService } from '../../src/modules/settings/settings.service.js';
import {
  NAME, PUBLIC_KEY, RUN, SECRET, TENANT, as, asOwner, cleanupStudents, closeAll, db, failure, inTx, installFake, lmsRows, mkGrade, mkStudent,
  mkSubject, pool, ready, roleUser, uninstallFake,
} from './lms-fixtures.js';
import type { InProcessFake } from './fake-lms.js';

const api = new LmsController();
const M0 = firstOfMonth(cairoToday())!;
const students: number[] = [];
let fake: InProcessFake;
let gradeId = 0;
let subjectId = 0;

/** Back to a known configuration: test environment, instance 1001, enabled, our keys. */
async function configure(): Promise<void> {
  await pool.query("update lms_settings set paused_reason = null, paused_at = null where id = 1");
  await asOwner(() => api.putSettings({
    publicKey: PUBLIC_KEY, secret: SECRET, environment: 'test', instanceId: 1001, enabled: true, syncFromMonth: shiftMonth(M0, -1), confirmPendingRevocations: true,
  }));
}

beforeAll(async () => {
  if (!ready) return;
  // LMS notifications reach lms:sync holders: on the shared database, only this spec's users
  const u = await lmsUsers();
  restrictLmsNotificationsForTests([u.secretary, u.teacher]);
  fake = installFake();
  gradeId = await mkGrade();
  subjectId = await mkSubject();
});

beforeEach(() => {
  if (ready) fake.lms.reset();
});

afterAll(async () => {
  if (ready) {
    await pool.query("update lms_settings set enabled = false, paused_reason = null, paused_at = null where id = 1");
    await cleanupStudents(students);
    await pool.query('delete from lms_course_map where grade_id = $1', [gradeId]);
    uninstallFake();
    restrictLmsNotificationsForTests(null);
  }
  await closeAll();
});

describe.skipIf(!ready)('LMS REST', () => {
  it('teacher-limited users are refused everywhere, even with LMS permissions; lms:sync alone sees no settings', async () => {
    const teacher = roleUser(['teacher'], ['lms:manage', 'lms:sync', 'lms-subscription:read']);
    const calls: (() => Promise<unknown>)[] = [
      () => api.status(), () => api.getSettings(), () => api.putSettings({}), () => api.test({}), () => api.catalog({ refresh: false }),
      () => api.mappings(), () => api.saveMappings({ set: [], clear: [] }), () => api.retryMany({ status: 'attention' }),
      () => api.retry(1, {}), () => api.skip(1), () => api.student(1), () => api.account(1, { accountNumber: null }), () => api.lookup(1, {}),
    ];
    for (const call of calls) {
      expect(await failure(as(teacher, call))).toMatchObject({ status: 403, code: 'forbidden' });
    }
    const secretary = roleUser(['secretary']);
    expect(await failure(as(secretary, () => api.getSettings()))).toMatchObject({ status: 403 });
    expect(await failure(as(secretary, () => api.saveMappings({ set: [], clear: [] })))).toMatchObject({ status: 403 });
    await expect(as(secretary, () => api.status())).resolves.toMatchObject({ environment: expect.any(String) });
  });

  it('without ECMS_SECRET_KEY the settings cannot be saved (503) and the status says so', async () => {
    setSecretBoxForTests(createSecretBox(null));
    try {
      expect(await failure(asOwner(() => api.putSettings({ publicKey: PUBLIC_KEY, secret: SECRET })))).toMatchObject({ status: 503, code: 'lms_server_key_missing' });
      expect((await asOwner(() => api.status())).serverKeyReady).toBe(false);
    } finally {
      fake = installFake();
    }
  });

  it('saves keys write-only: hint and hasSecret back, the secret nowhere (DB, audit, responses, center settings)', async () => {
    await pool.query("update lms_settings set enabled = false, instance_id = null, instance_name = null, environment = 'test', paused_reason = null, sync_from_month = null where id = 1");
    const dto = await asOwner(() => api.putSettings({ publicKey: PUBLIC_KEY, secret: SECRET, environment: 'test' }));
    expect(dto).toMatchObject({ publicKeyHint: 'pk_lmsdev_…abcd', hasSecret: true, enabled: false, serverKeyReady: true });
    expect(JSON.stringify(dto)).not.toContain(SECRET);
    const got = await asOwner(() => api.getSettings());
    expect(JSON.stringify(got)).not.toContain(SECRET);
    expect(JSON.stringify(got)).not.toContain(PUBLIC_KEY);
    const raw = await pool.query<{ secret_enc: string }>('select secret_enc from lms_settings where id = 1');
    expect(raw.rows[0]!.secret_enc).toMatch(/^v1\./);
    expect(raw.rows[0]!.secret_enc).not.toContain(SECRET);
    const auditRow = await pool.query<{ changes: unknown }>("select changes from audit_log where model = 'lms-settings' order by id desc limit 1");
    expect(auditRow.rows[0]!.changes).toMatchObject({ secretChanged: true });
    expect(JSON.stringify(auditRow.rows[0]!.changes)).not.toContain(SECRET);
    const center = await asOwner(() => new SettingsService().getCenter());
    expect(JSON.stringify(center)).not.toContain(SECRET);
    const events = await pool.query('select * from lms_events order by id desc limit 50');
    expect(JSON.stringify(events.rows)).not.toContain(SECRET);
  });

  it('connection test: unsaved values, then the saved ones (remembered); refusals are ok:false', async () => {
    const bad = await asOwner(() => api.test({ secret: 'wrong-secret' }));
    expect(bad).toMatchObject({ ok: false, code: 'lms_auth_failed', instances: [] });
    expect(bad.message?.ar).toContain('المنصة التعليمية');
    const good = await asOwner(() => api.test({}));
    expect(good).toMatchObject({ ok: true, code: 'ok', environment: 'test', instances: [{ id: 1001, name: 'Demo Academy' }, { id: 1002, name: 'Sandbox Campus' }] });
    expect(await asOwner(() => api.getSettings())).toMatchObject({ lastTestOk: true, lastTestCode: 'ok' });
  });

  it('enabling needs an instance among get_instances; production needs confirmation and clears the instance', async () => {
    expect(await failure(asOwner(() => api.putSettings({ enabled: true })))).toMatchObject({ status: 409, code: 'lms_not_configured' });
    expect(await failure(asOwner(() => api.putSettings({ instanceId: 4242, enabled: true })))).toMatchObject({ status: 422, code: 'lms_instance_not_found' });
    const on = await asOwner(() => api.putSettings({ instanceId: 1001, enabled: true }));
    expect(on).toMatchObject({ enabled: true, instanceId: 1001, instanceName: 'Demo Academy', syncFromMonth: M0 });
    expect(await failure(asOwner(() => api.putSettings({ environment: 'production' })))).toMatchObject({ status: 409, code: 'lms_confirm_production' });
    const prod = await asOwner(() => api.putSettings({ environment: 'production', confirmProduction: true, confirmPendingRevocations: true }));
    expect(prod).toMatchObject({ environment: 'production', instanceId: null, enabled: false });
    // a wrong secret while enabling is refused before anything is saved
    expect(await failure(asOwner(() => api.putSettings({ environment: 'test', instanceId: 1001, enabled: true, secret: 'wrong-secret' })))).toMatchObject({ status: 422, code: 'lms_auth_failed' });
    expect((await asOwner(() => api.getSettings())).environment).toBe('production');
    await configure();
    expect(await asOwner(() => api.getSettings())).toMatchObject({ environment: 'test', instanceId: 1001, enabled: true, paused: false });
  });

  it('catalog: compact courses with groups and category names, cached', async () => {
    await configure();
    const cat = await asOwner(() => api.catalog({ refresh: true }));
    expect(cat).toMatchObject({ environment: 'test', instanceId: 1001, truncated: false });
    expect(cat.courses.find((c) => c.id === 9003)).toMatchObject({ name: 'Algebra I', shortName: 'ALG101', categoryName: 'Mathematics / Algebra', groups: [{ id: 9503, name: 'Morning Group' }] });
    const calls = fake.lms.callsOf('get_catalog').length;
    await asOwner(() => api.catalog({ refresh: false }));
    expect(fake.lms.callsOf('get_catalog')).toHaveLength(calls);
  });

  it('mappings: validated against the catalog, names snapshotted, cleared again', async () => {
    await configure();
    expect(await failure(asOwner(() => api.saveMappings({ set: [{ gradeId, subjectId: null, periodMonth: M0, courseId: 777 }], clear: [] }))))
      .toMatchObject({ status: 422, code: 'lms_invalid_course' });
    expect(await failure(asOwner(() => api.saveMappings({ set: [{ gradeId, subjectId: null, periodMonth: M0, courseId: 9001 }], clear: [] }))))
      .toMatchObject({ status: 422, code: 'lms_group_required' });
    expect(await failure(asOwner(() => api.saveMappings({ set: [{ gradeId, subjectId: null, periodMonth: M0, courseId: 9002, groupId: 9501 }], clear: [] }))))
      .toMatchObject({ status: 422, code: 'lms_group_required' });
    expect(await failure(asOwner(() => api.saveMappings({ set: [{ gradeId: 987_654, subjectId: null, periodMonth: M0, courseId: null }], clear: [] }))))
      .toMatchObject({ status: 422, code: 'invalid_reference' });
    const r = await asOwner(() => api.saveMappings({
      set: [
        { gradeId, subjectId: null, periodMonth: M0, courseId: 9001, groupId: 9501 },
        { gradeId, subjectId, periodMonth: M0, courseId: null },
      ], clear: [],
    }));
    expect(r).toMatchObject({ saved: 2, cleared: 0, activeUnchanged: 0 });
    const got = await as(roleUser(['secretary']), () => api.mappings());
    const mine = got.mappings.filter((m) => m.gradeId === gradeId);
    expect(mine).toEqual([
      expect.objectContaining({ subjectId: null, periodMonth: M0, courseId: 9001, groupId: 9501, courseName: 'Physics 101', groupName: 'Group A', activeCount: 0 }),
      expect.objectContaining({ subjectId, periodMonth: M0, courseId: null, groupId: null, courseName: null }),
    ]);
    expect(mine[0]!.courseMeta).toMatchObject({ shortName: 'PHY101', hasGroups: true });
    expect(got.grades.some((g) => g.id === gradeId)).toBe(true);
    expect(got.months).toHaveLength(12);
    const c = await asOwner(() => api.saveMappings({ set: [], clear: [{ gradeId, subjectId, periodMonth: M0 }] }));
    expect(c).toMatchObject({ saved: 0, cleared: 1 });
  });

  it('student tab, manual account number (validated, audited) and lookup (nothing stored)', async () => {
    await configure();
    const sid = await mkStudent({ gradeId, phone: '+201000000001', nationalId: '30004181200123' });
    students.push(sid);
    const sec = roleUser(['secretary']);
    expect(await as(sec, () => api.student(sid))).toMatchObject({ studentId: sid, manualAccountNumber: null, auto: null, effective: null, rows: [] });
    expect(await failure(as(sec, () => api.student(987_654_321)))).toMatchObject({ status: 404 });
    const saved = await as(sec, () => api.account(sid, { accountNumber: '10000000001' }));
    expect(saved).toMatchObject({ manualAccountNumber: '10000000001', effective: { accountNumber: '10000000001', source: 'manual' } });
    const audit = await pool.query("select changes from audit_log where model = 'lms-student-account' and record_id = $1", [sid]);
    expect(audit.rows[0]!.changes).toEqual({ manualAccountNumber: [null, '10000000001'] });
    const found = await as(sec, () => api.lookup(sid, {}));
    expect(found.candidates).toEqual([
      { accountNumber: '10000000001', displayName: 'Yara Hassan', educationGrade: 'Grade 10', matchedBy: 'phone', nidMatch: true },
      { accountNumber: '10000000002', displayName: 'Omar Hassan', educationGrade: 'Grade 7', matchedBy: 'phone', nidMatch: null },
    ]);
    expect(found.searched).toEqual([{ identifier: '+201000000001', matchedBy: 'phone', found: 2 }]);
    // a free-text identifier: account numbers only, never the names / grades of whoever owns it
    const byEmail = await as(sec, () => api.lookup(sid, { identifier: 'nour.adel@example.com' }));
    expect(byEmail.candidates).toEqual([{ accountNumber: '10000000003', displayName: null, educationGrade: null, matchedBy: 'identifier', nidMatch: null }]);
    // the student's own mobile typed in: named like the default search
    expect((await as(sec, () => api.lookup(sid, { identifier: '01000000001' }))).candidates[0]).toMatchObject({ displayName: 'Yara Hassan', matchedBy: 'phone' });
    const lookups = await pool.query("select changes from audit_log where model = 'lms-lookup' and record_id = $1 order by id", [sid]);
    expect(lookups.rows.map((r) => r.changes)).toEqual([
      { searched: [{ matchedBy: 'phone', found: 2 }], freeText: false },
      { searched: [{ matchedBy: 'identifier', found: 1 }], freeText: true },
      { searched: [{ matchedBy: 'phone', found: 2 }], freeText: false },
    ]);
    expect(JSON.stringify(lookups.rows)).not.toContain('nour');
    const acc = await pool.query('select auto_account_number from lms_student_accounts where student_id = $1', [sid]);
    expect(acc.rows[0]!.auto_account_number).toBeNull();
    const cleared = await as(sec, () => api.account(sid, { accountNumber: null }));
    expect(cleared.manualAccountNumber).toBeNull();
  });

  it('retry and skip follow the status rules; an old in-doubt write needs confirmation', async () => {
    await configure();
    const sid = await mkStudent({ gradeId });
    students.push(sid);
    const ins = async (status: string, extra = '') => (await db.execute(sql.raw(`
      insert into lms_subscriptions (student_id, period_month, environment, instance_id, slot_key, status, ${extra ? 'in_doubt, doubt_since, op, op_key,' : ''} desired)
      values (${sid}, '${shiftMonth(M0, -6 - Math.floor(Math.random() * 6))}', 'test', 1001, 'g${gradeId}-${RUN}-${status}${Math.random()}', '${status}', ${extra} true) returning id`))).rows[0] as { id: number };
    const failed = await ins('failed');
    const sec = roleUser(['secretary']);
    expect(await as(sec, () => api.skip(failed.id))).toMatchObject({ status: 'disabled', statusReason: 'skipped', canRetry: true, canSkip: false });
    expect(await as(sec, () => api.retry(failed.id, {}))).toMatchObject({ status: 'pending', statusReason: null, attempts: 0 });
    const active = await ins('active');
    expect(await failure(as(sec, () => api.skip(active.id)))).toMatchObject({ status: 409, code: 'lms_not_retryable' });
    expect(await failure(as(sec, () => api.retry(active.id, {})))).toMatchObject({ status: 409, code: 'lms_not_retryable' });
    const doubt = await ins('pending', `true, now() - interval '21 hours', 'create', 'ecms-x-1-0',`);
    const row = (await as(sec, () => api.student(sid))).rows.find((r) => r.id === doubt.id)!;
    expect(row).toMatchObject({ inDoubt: true, retryNeedsConfirm: true });
    expect(await failure(as(sec, () => api.retry(doubt.id, {})))).toMatchObject({ status: 409, code: 'lms_confirm_in_doubt' });
    // 21 h: the LMS still remembers the key (24 h): the same key again, confirmed
    const confirmed = await as(sec, () => api.retry(doubt.id, { confirmInDoubt: true }));
    expect(confirmed).toMatchObject({ inDoubt: true, status: 'pending', statusReason: 'in_doubt_confirmed' });
    expect((await pool.query('select op_seq, op_key from lms_subscriptions where id = $1', [doubt.id])).rows[0]).toEqual({ op_seq: 0, op_key: 'ecms-x-1-0' });
    // 25 h: the key is forgotten: a confirmed retry is a new operation (new key)
    const old = await ins('failed', `true, now() - interval '25 hours', 'create', 'ecms-x-2-0',`);
    expect(await failure(as(sec, () => api.retry(old.id, {})))).toMatchObject({ status: 409, code: 'lms_confirm_in_doubt' });
    expect(await as(sec, () => api.retry(old.id, { confirmInDoubt: true }))).toMatchObject({ inDoubt: false, status: 'pending' });
    expect((await pool.query('select op_seq, op_key from lms_subscriptions where id = $1', [old.id])).rows[0]).toEqual({ op_seq: 1, op_key: null });
    const bulk = await as(sec, () => api.retryMany({ ids: [failed.id, active.id] }));
    expect(bulk).toEqual({ queued: 1, skipped: 1 });
    expect(await failure(as(testOwner, () => api.retry(987_654_321, {})))).toMatchObject({ status: 404 });
  });
});

/* ================================================================== Part 2 — the worker against real money flows */

const OWNER = { userId: 1, ip: null };
const conn = db as unknown as TenantConn;

interface World {
  groupId: number;
  planId: number;
  subjectId: number;
}

/** A group of `grade` (its own subject, teacher and monthly plan of 300), running since 3 months ago. */
async function mkWorld(grade: number, subject?: number): Promise<World> {
  const sub = subject ?? (await mkSubject());
  const t = `${RUN}${Math.random().toString(36).slice(2, 7)}`;
  const teacher = (await pool.query<{ id: number }>("insert into teachers (name_ar, title) values ($1, 'mr') returning id", [`مدرس المنصة ${t}`])).rows[0]!.id;
  const planId = (await pool.query<{ id: number }>("insert into payment_plans (name_ar, type, amount, due_day) values ($1, 'monthly', 300, 1) returning id", [`شهري المنصة ${t}`])).rows[0]!.id;
  const groupId = (await pool.query<{ id: number }>(
    `insert into groups (code, name, subject_id, teacher_id, grade_id, capacity, schedule, start_date, default_plan_id, state)
     values ($1, $1, $2, $3, $4, 50, '[]'::jsonb, $5, $6, 'active') returning id`,
    [`LMSG${t}`, sub, teacher, grade, shiftMonth(M0, -3), planId],
  )).rows[0]!.id;
  return { groupId, planId, subjectId: sub };
}

async function enroll(studentId: number, groupId: number, o: { startDate?: string; discountPercent?: number } = {}): Promise<number> {
  await inTx((tx) => enrollStudents(tx, groupId, {
    studentIds: [studentId], startDate: o.startDate ?? M0,
    ...(o.discountPercent ? { discountType: 'percent' as const, discountValue: o.discountPercent } : {}),
  }, 1));
  return (await pool.query<{ id: number }>('select id from enrollments where student_id = $1 and group_id = $2 order by id desc limit 1', [studentId, groupId])).rows[0]!.id;
}

/** The open monthly installment of a month (residual and id). */
async function monthly(studentId: number, month: string, groupId?: number): Promise<{ id: number; residual: number; state: string }> {
  const r = await pool.query<{ id: number; residual: number; state: string }>(
    `select id, residual::float8 as residual, state from installments where student_id = $1 and period_month = $2 and kind = 'monthly'
       and state in ('open', 'paid') ${groupId ? 'and group_id = $3' : ''} order by id desc limit 1`,
    groupId ? [studentId, month, groupId] : [studentId, month],
  );
  return r.rows[0]!;
}

/** Pay `amount` of one month's installment (all of it by default). Returns the payment id. */
async function payMonth(studentId: number, month: string, amount?: number, groupId?: number): Promise<number> {
  const i = await monthly(studentId, month, groupId);
  const a = amount ?? i.residual;
  const r = await inTx((tx) => collectPayment(tx, { studentId, amount: a, method: 'cash', allocations: [{ installmentId: i.id, amount: a }] }, null, OWNER));
  return r.paymentId;
}

const voidPay = (paymentId: number) => inTx((tx) => voidPayment(tx, paymentId, 'تصحيح', OWNER));

async function mapCell(grade: number, subject: number | null, month: string, courseId: number | null, groupId: number | null = null): Promise<void> {
  await pool.query(
    `insert into lms_course_map (grade_id, period_month, subject_id, environment, instance_id, lms_course_id, lms_group_id, course_name, group_name)
     select $1, $2, $3, s.environment, s.instance_id, $4, $5, $6, $7 from lms_settings s where s.id = 1
     on conflict (grade_id, period_month, environment, instance_id, coalesce(subject_id, 0)) do update set lms_course_id = excluded.lms_course_id,
       lms_group_id = excluded.lms_group_id, course_name = excluded.course_name, group_name = excluded.group_name`,
    [grade, month, subject, courseId, groupId, courseId ? `Course ${courseId}` : null, groupId ? `Group ${groupId}` : null],
  );
}

const drain = (studentIds: readonly number[], o: Omit<DrainOptions, 'studentIds'> = {}) =>
  asOwner(() => drainCenter(conn, TENANT, { offGraceSec: 0, ...o, studentIds }));

/**
 * Pretend the LMS calls of these rows (and of every row of this spec using the same account) happened `sec` seconds
 * earlier (the 130 s spacing), and make the rows due.
 */
async function age(rowIds: readonly number[], sec: number): Promise<void> {
  await pool.query(`update lms_events set at = at - make_interval(secs => $2) where row_id = any($1::int[])
    or row_id in (select id from lms_subscriptions where student_id = any($3::int[]))`, [rowIds, sec, students]);
  await pool.query(`update lms_subscriptions set next_attempt_at = now() where id = any($1::int[]) and next_attempt_at is not null`, [rowIds]);
}

const creates = () => fake.lms.callsOf('create_subscription').filter((c) => c.code === 200 && !c.replayed);
const writesOf = (callname: string) => fake.lms.callsOf(callname);

/** A unique Egyptian mobile and an LMS account on it. */
let phoneSeq = 0;
function account(o: { nid?: string | null } = {}): { phone: string; accountNumber: string } {
  phoneSeq++;
  const tail = `${Date.now() % 1_000_000}${phoneSeq}`.padStart(8, '0').slice(-8);
  const phone = `+20115${tail.slice(0, 7)}${phoneSeq % 10}`.slice(0, 13);
  const accountNumber = `5${Date.now().toString().slice(-8)}${String(phoneSeq).padStart(3, '0')}`;
  fake.lms.seedAccounts({ phone, accountNumber, displayName: 'Student', nid: o.nid ?? null });
  return { phone, accountNumber };
}

async function paidStudent(grade: number, w: World, o: { nid?: string | null; months?: string[] } = {}): Promise<{ sid: number; acct: ReturnType<typeof account>; payments: number[] }> {
  const acct = account({ nid: o.nid });
  const sid = await mkStudent({ gradeId: grade, phone: acct.phone, nationalId: o.nid ?? null });
  students.push(sid);
  await enroll(sid, w.groupId);
  const months = o.months ?? [M0];
  if (months.some((m) => m > M0)) await inTx((tx) => ensureMonthlyCharges(tx, { studentId: sid, asOf: months.reduce((a, b) => (a > b ? a : b)) }));
  const payments: number[] = [];
  for (const m of months) payments.push(await payMonth(sid, m));
  return { sid, acct, payments };
}

describe.skipIf(!ready)('LMS worker over real money flows', () => {
  let grade = 0;
  let w: World;

  beforeAll(async () => {
    if (!ready) return;
    grade = await mkGrade();
    w = await mkWorld(grade);
  });

  beforeEach(async () => {
    if (!ready) return;
    await configure();
    await mapCell(grade, null, M0, 9001, 9501);
    await mapCell(grade, null, shiftMonth(M0, 1), 9002);
  });

  it('a full payment makes exactly one create (account by mobile); a partial payment none; a second drain nothing', async () => {
    const { sid, acct } = await paidStudent(grade, w);
    const partial = await mkStudent({ gradeId: grade, phone: account().phone });
    students.push(partial);
    await enroll(partial, w.groupId);
    await payMonth(partial, M0, 100);
    const r = await drain([sid, partial]);
    expect(r.skipped).toBeNull();
    expect(creates()).toHaveLength(1);
    expect(creates()[0]!.data).toMatchObject({ instance_id: 1001, account_number: acct.accountNumber, course_id: 9001, group_id: 9501, idempotency_key: expect.stringMatching(/^ecms-9101-\d+-0$/) });
    const [row] = await lmsRows([sid]);
    expect(row).toMatchObject({ status: 'active', desired: true, slotKey: `g${grade}`, courseId: 9001, groupId: 9501, accountNumber: acct.accountNumber, accountSource: 'phone', inDoubt: false, opSeq: 0 });
    expect(row!['subscriptionId']).toBeGreaterThanOrEqual(8001);
    expect(await lmsRows([partial])).toEqual([]);
    const auto = await pool.query('select auto_account_number, auto_source from lms_student_accounts where student_id = $1', [sid]);
    expect(auto.rows[0]).toEqual({ auto_account_number: acct.accountNumber, auto_source: 'phone' });
    const ev = await pool.query("select op, code, outcome from lms_events where row_id = $1 order by id", [row!['id']]);
    expect(ev.rows.map((e) => e.op)).toEqual(['get_accounts_by_user', 'create_subscription']);
    await drain([sid, partial]);
    expect(fake.lms.calls.filter((c) => c.callname.endsWith('_subscription'))).toHaveLength(1);
    // the rest of the month paid: now it subscribes
    await payMonth(partial, M0);
    await drain([partial]);
    expect(creates()).toHaveLength(2);
  });

  it('a 100%-discounted month subscribes (inserted already settled)', async () => {
    const acct = account();
    const sid = await mkStudent({ gradeId: grade, phone: acct.phone });
    students.push(sid);
    await enroll(sid, w.groupId, { discountPercent: 100 });
    expect((await monthly(sid, M0)).residual).toBe(0);
    await drain([sid]);
    expect((await lmsRows([sid]))[0]).toMatchObject({ status: 'active', accountNumber: acct.accountNumber });
  });

  it('credit spent by billing (refreshMonthlyCharges, conn.transaction) subscribes the next month; the daily hook runs the LMS pass', async () => {
    const acct = account();
    const sid = await mkStudent({ gradeId: grade, phone: acct.phone });
    students.push(sid);
    await enroll(sid, w.groupId);
    const i = await monthly(sid, M0);
    // 2 months paid at once: the second becomes credit until the next month is billed
    await inTx((tx) => collectPayment(tx, { studentId: sid, amount: i.residual + 300, method: 'cash' }, null, OWNER));
    await drain([sid]);
    expect((await lmsRows([sid])).map((r) => r['periodMonth'])).toEqual([M0]);
    const billed = await asOwner(() => refreshMonthlyCharges(conn, { studentId: sid, asOf: shiftMonth(M0, 1) }));
    expect(billed).toBe(1);
    expect((await monthly(sid, shiftMonth(M0, 1))).residual).toBe(0);
    await drain([sid]);
    expect((await lmsRows([sid])).map((r) => [r['periodMonth'], r['status'], r['courseId']])).toEqual([[M0, 'active', 9001], [shiftMonth(M0, 1), 'active', 9002]]);
    // the daily pass, as the billing job runs it after its notifications (registered hook)
    registerDailyCenterHook(lmsDailyHook);
    class Job extends MonthlyBillingJob {
      run(t: TenantRecord, asOf: string) {
        return this.runDailyHooks(db, t, asOf);
      }
    }
    await pool.query("insert into lms_events (op, outcome, at) values ('get_instances', 'ok', now() - interval '200 days')");
    await new Job().run(TENANT, cairoToday());
    const old = await pool.query("select count(*)::int as n from lms_events where at < now() - interval '180 days'");
    expect(old.rows[0]!.n).toBe(0);
  });

  it('void within 7 days removes (not billed); older than 8 days suspends (billed); paid again unsuspends', async () => {
    const a = await paidStudent(grade, w);
    await drain([a.sid]);
    await voidPay(a.payments[0]!);
    await drain([a.sid]);
    expect(writesOf('remove_subscription')).toHaveLength(1);
    expect((await lmsRows([a.sid]))[0]).toMatchObject({ status: 'removed', desired: false });

    const b = await paidStudent(grade, w);
    await drain([b.sid]);
    const [rowB] = await lmsRows([b.sid]);
    await pool.query("update lms_subscriptions set subscribed_at = now() - interval '9 days' where id = $1", [rowB!['id']]);
    await voidPay(b.payments[0]!);
    await drain([b.sid]);
    expect(writesOf('suspend_subscription').map((c) => c.data['subscription_id'])).toEqual([rowB!['subscriptionId']]);
    expect((await lmsRows([b.sid]))[0]).toMatchObject({ status: 'suspended', statusReason: 'window_expired' });
    await payMonth(b.sid, M0);
    await drain([b.sid]);
    // lifecycle ops on one subscription are spaced 130 s apart
    expect(writesOf('unsuspend_subscription')).toHaveLength(0);
    await age([rowB!['id'] as number], 200);
    await drain([b.sid]);
    expect(writesOf('unsuspend_subscription')).toHaveLength(1);
    expect((await lmsRows([b.sid]))[0]).toMatchObject({ status: 'active', desired: true, subscriptionId: rowB!['subscriptionId'] });

    // the LMS refuses the remove (window passed on its clock): suspend instead, in the same pass
    const c = await paidStudent(grade, w);
    await drain([c.sid]);
    fake.lms.advance(8 * 86_400 - 3_600);
    await voidPay(c.payments[0]!);
    await drain([c.sid]);
    const removes = writesOf('remove_subscription');
    expect(removes.at(-1)!.code).toBe(409);
    expect((await lmsRows([c.sid]))[0]).toMatchObject({ status: 'suspended', statusReason: 'window_expired' });
    expect(creates()).toHaveLength(3);
  });

  it('«إيقاف مؤقت»: a paid month is suspended and stays so (drains, the daily pass, a void and a re-pay); «استئناف» resumes', async () => {
    const a = await paidStudent(grade, w);
    await drain([a.sid]);
    const [row] = await lmsRows([a.sid]);
    const id = row!['id'] as number;
    expect(row).toMatchObject({ status: 'active', desired: true, courseId: 9001 });
    const sec = roleUser(['secretary']);
    const held = await as(sec, () => api.hold(id, { reason: 'غياب متكرر' }));
    expect(held).toMatchObject({ canHold: false, canRelease: true, canRetry: false, hold: { lmsCourseId: 9001, reason: 'غياب متكرر' } });
    expect(await as(sec, () => api.hold(id, {}))).toMatchObject({ hold: { reason: 'غياب متكرر' } }); // idempotent

    // lifecycle ops are spaced 130 s from the create
    await age([id], 200);
    await drain([a.sid]);
    expect(writesOf('suspend_subscription').filter((c) => c.data['subscription_id'] === row!['subscriptionId'])).toHaveLength(1);
    expect((await lmsRows([a.sid]))[0]).toMatchObject({ status: 'suspended', statusReason: 'staff_hold', desired: true });
    const revoked = await pool.query("select count(*)::int as n from notifications where kind = 'lms.access_revoked' and dedupe_key like $1", [`lms-revoked:${id}:%`]);
    expect(revoked.rows[0].n).toBe(0);

    // nothing undoes it: later drains, the daily pass, a void and a re-pay of the month
    const unsuspends = () => writesOf('unsuspend_subscription').filter((c) => c.data['subscription_id'] === row!['subscriptionId']).length;
    await age([id], 200);
    await drain([a.sid]);
    await asOwner(() => lmsDaily(conn, TENANT, cairoToday()));
    await age([id], 200);
    await drain([a.sid]);
    await voidPay(a.payments[0]!);
    await drain([a.sid]);
    await payMonth(a.sid, M0);
    await age([id], 400);
    await drain([a.sid]);
    expect(unsuspends()).toBe(0);
    expect((await lmsRows([a.sid]))[0]).toMatchObject({ status: 'suspended', desired: true });

    // «استئناف»: the paid month is unsuspended
    const released = await as(sec, () => api.release(id));
    expect(released).toMatchObject({ hold: null, canHold: true, canRelease: false });
    await age([id], 200);
    await drain([a.sid]);
    expect(unsuspends()).toBe(1);
    expect((await lmsRows([a.sid]))[0]).toMatchObject({ status: 'active', desired: true, subscriptionId: row!['subscriptionId'] });
    const trail = await pool.query("select action from audit_log where model = 'lms-subscription' and record_id = $1 order by id", [id]);
    expect(trail.rows.map((r: { action: string }) => r.action)).toEqual(['hold', 'release']);
  });

  it('«إيقاف مؤقت» holds the course: a month on the same course is not created while held, then created on «استئناف»; another course syncs', async () => {
    await mapCell(grade, null, shiftMonth(M0, 1), 9001, 9501); // next month on the same course and group
    const a = await paidStudent(grade, w);
    await drain([a.sid]);
    const [m0] = await lmsRows([a.sid]);
    const sec = roleUser(['secretary']);
    await as(sec, () => api.hold(m0!['id'] as number, {}));
    await inTx((tx) => ensureMonthlyCharges(tx, { studentId: a.sid, asOf: shiftMonth(M0, 1) }));
    await payMonth(a.sid, shiftMonth(M0, 1));
    const before = creates().length;
    await drain([a.sid]);
    const next = (await lmsRows([a.sid])).find((r) => r['periodMonth'] === shiftMonth(M0, 1))!;
    expect(next).toMatchObject({ desired: true, subscriptionId: null });
    expect(creates().length).toBe(before);
    expect((await as(sec, () => api.student(a.sid))).rows.find((r) => r.id === next['id'])).toMatchObject({ hold: { lmsCourseId: 9001 }, canRetry: false });
    await as(sec, () => api.release(m0!['id'] as number));
    await age([m0!['id'] as number], 200);
    await drain([a.sid]);
    // released: the month is subscribed (a second create on the course within 2 min collapses and is deferred, as always)
    fake.lms.advance(300);
    await age([m0!['id'] as number, next['id'] as number], 200);
    await drain([a.sid]);
    const after = (await lmsRows([a.sid])).find((r) => r['id'] === next['id'])!;
    expect(after).toMatchObject({ status: 'active', desired: true });
    expect(after['subscriptionId']).not.toBeNull();

    // no course (no mapping): refused
    const ins = (await db.execute(sql.raw(`insert into lms_subscriptions (student_id, period_month, environment, instance_id, slot_key, status, desired)
      values (${a.sid}, '${shiftMonth(M0, -7)}', 'test', 1001, 'nomap:g${grade}-${RUN}', 'no_mapping', true) returning id`))).rows[0] as { id: number };
    expect(await failure(as(sec, () => api.hold(ins.id, {})))).toMatchObject({ status: 409, code: 'lms_hold_no_course' });
  });

  it('void and re-pay inside the grace, or a void whose month credit covers again, make no call', async () => {
    const a = await paidStudent(grade, w);
    await drain([a.sid]);
    const calls = fake.lms.calls.length;
    await voidPay(a.payments[0]!);
    await drain([a.sid], { offGraceSec: 300 });
    expect((await lmsRows([a.sid]))[0]).toMatchObject({ status: 'removing', desired: false });
    await payMonth(a.sid, M0);
    await drain([a.sid], { offGraceSec: 300 });
    expect((await lmsRows([a.sid]))[0]).toMatchObject({ status: 'active', desired: true });
    expect(fake.lms.calls.length).toBe(calls);

    // credit of another payment re-covers the voided month
    const b = await paidStudent(grade, w);
    await inTx((tx) => collectPayment(tx, { studentId: b.sid, amount: 300, method: 'cash' }, null, OWNER)); // credit
    await drain([b.sid]);
    const before = fake.lms.calls.length;
    await voidPay(b.payments[0]!);
    expect((await monthly(b.sid, M0)).residual).toBe(0);
    await drain([b.sid]);
    expect(fake.lms.calls.length).toBe(before);
    expect((await lmsRows([b.sid]))[0]).toMatchObject({ status: 'active' });
  });

  it('a plan change or a move to another group of the grade never makes a second subscription', async () => {
    const a = await paidStudent(grade, w);
    await drain([a.sid]);
    const enrollmentId = (await pool.query<{ id: number }>('select id from enrollments where student_id = $1', [a.sid])).rows[0]!.id;
    const plan2 = (await pool.query<{ id: number }>("insert into payment_plans (name_ar, type, amount, due_day) values ($1, 'monthly', 300, 5) returning id", [`خطة بديلة ${RUN}${a.sid}`])).rows[0]!.id;
    await inTx(async (tx) => {
      await lockStudents(tx, [a.sid]);
      await createStudentPlan(tx, { studentId: a.sid, enrollmentId, planId: plan2, startDate: M0 }, 1);
    });
    expect((await monthly(a.sid, M0)).residual).toBe(0);
    const w2 = await mkWorld(grade);
    await pool.query("update installments set group_id = $2 where student_id = $1 and kind = 'monthly' and state in ('open', 'paid')", [a.sid, w2.groupId]);
    await drain([a.sid]);
    expect(creates()).toHaveLength(1);
    const rows = await lmsRows([a.sid]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'active', desired: true });
  });

  it('grade-wide mapping: two subjects → one subscription; subject mappings → two', async () => {
    const wA = await mkWorld(grade);
    const acct = account();
    const s1 = await mkStudent({ gradeId: grade, phone: acct.phone });
    students.push(s1);
    await enroll(s1, w.groupId);
    await enroll(s1, wA.groupId);
    await payMonth(s1, M0, undefined, w.groupId);
    await payMonth(s1, M0, undefined, wA.groupId);
    await drain([s1]);
    expect(creates()).toHaveLength(1);
    const one = await lmsRows([s1]);
    expect(one).toHaveLength(1);
    expect((one[0]!['sources'] as number[]).length).toBe(2);

    const g2 = await mkGrade();
    const x = await mkWorld(g2);
    const y = await mkWorld(g2);
    await mapCell(g2, x.subjectId, M0, 9001, 9502);
    await mapCell(g2, y.subjectId, M0, 9002);
    const acct2 = account();
    const s2 = await mkStudent({ gradeId: g2, phone: acct2.phone });
    students.push(s2);
    await enroll(s2, x.groupId);
    await enroll(s2, y.groupId);
    await payMonth(s2, M0, undefined, x.groupId);
    await payMonth(s2, M0, undefined, y.groupId);
    await drain([s2]);
    const two = await lmsRows([s2]);
    expect(two.map((r) => [r['slotKey'], r['courseId'], r['status']]).sort()).toEqual([
      [`g${g2}s${x.subjectId}`, 9001, 'active'], [`g${g2}s${y.subjectId}`, 9002, 'active'],
    ].sort());
    expect(creates()).toHaveLength(3);
  });

  it('«بدون دورة» disables the month; no mapping waits until one is saved; then it is processed', async () => {
    const g3 = await mkGrade();
    const w3 = await mkWorld(g3);
    const { sid } = await paidStudent(g3, w3);
    await drain([sid]);
    expect(await lmsRows([sid])).toEqual([expect.objectContaining({ status: 'no_mapping', slotKey: `nomap:g${g3}s${w3.subjectId}` })]);
    expect(creates()).toHaveLength(0);
    await asOwner(() => api.saveMappings({ set: [{ gradeId: g3, subjectId: null, periodMonth: M0, courseId: null }], clear: [] }));
    await drain([sid]);
    expect(await lmsRows([sid])).toEqual([expect.objectContaining({ status: 'disabled', statusReason: 'no_course', slotKey: `none:g${g3}` })]);
    const r = await asOwner(() => api.saveMappings({ set: [{ gradeId: g3, subjectId: null, periodMonth: M0, courseId: 9002 }], clear: [] }));
    expect(r.requeued).toBeGreaterThanOrEqual(1);
    await drain([sid]);
    expect(await lmsRows([sid])).toEqual([expect.objectContaining({ status: 'active', slotKey: `g${g3}`, courseId: 9002 })]);
    expect(creates()).toHaveLength(1);
  });

  it('no account waits (and tells lms:sync holders, never teacher-limited users); a manual number then subscribes', async () => {
    const users = await lmsUsers();
    const sid = await mkStudent({ gradeId: grade, phone: '+201099999' + String(Date.now() % 1000).padStart(3, '0') });
    students.push(sid);
    await enroll(sid, w.groupId);
    await payMonth(sid, M0);
    await drain([sid]);
    const [row] = await lmsRows([sid]);
    expect(row).toMatchObject({ status: 'no_account', accountNumber: null });
    expect(creates()).toHaveLength(0);
    const got = await pool.query(`select r.user_id from notification_receipts r join notifications n on n.id = r.notification_id
      where n.kind = 'lms.no_account' and n.dedupe_key = $1`, [`lms-no-account:${row!['id']}`]);
    const ids = got.rows.map((x) => x.user_id as number);
    expect(ids).toContain(users.secretary);
    expect(ids).not.toContain(users.teacher);
    // a second drain does not tell again
    await pool.query('update lms_subscriptions set next_attempt_at = now() where id = $1', [row!['id']]);
    await drain([sid]);
    const n = await pool.query("select count(*)::int as n from notifications where kind = 'lms.no_account' and dedupe_key = $1", [`lms-no-account:${row!['id']}`]);
    expect(n.rows[0]!.n).toBe(1);
    const manual = `66${String(Date.now()).slice(-9)}`;
    fake.lms.seedAccounts({ accountNumber: manual, displayName: 'Manual' });
    await as(roleUser(['secretary']), () => api.account(sid, { accountNumber: manual }));
    await drain([sid]);
    expect((await lmsRows([sid]))[0]).toMatchObject({ status: 'active', accountNumber: manual, accountSource: 'manual' });
  });

  it('ambiguous mobile: the national ID breaks the tie; a guardian match that contradicts the national ID is rejected', async () => {
    const amb = await mkStudent({ gradeId: grade, phone: '01000000001' });
    students.push(amb);
    await enroll(amb, w.groupId);
    await payMonth(amb, M0);
    await drain([amb]);
    expect((await lmsRows([amb]))[0]).toMatchObject({ status: 'ambiguous' });
    await pool.query("update students set national_id = null where national_id = '30004181200123'");
    await pool.query("update students set national_id = '30004181200123' where id = $1", [amb]);
    // 10000000001 got a create moments ago in another test (same account, course, group): the 130 s spacing
    await age([], 200);
    await pool.query("update lms_subscriptions set next_attempt_at = now() where student_id = $1", [amb]);
    await drain([amb]);
    expect((await lmsRows([amb]))[0]).toMatchObject({ status: 'active', accountNumber: '10000000001', accountSource: 'nid' });

    phoneSeq++;
    const guardianPhone = `+2011277${String(Date.now() % 100000).padStart(5, '0')}`.slice(0, 13);
    fake.lms.seedAccounts({ phone: guardianPhone, accountNumber: '777000111222', nid: '29001011234567' });
    const g = await mkStudent({ gradeId: grade, guardianPhone, nationalId: `3${String(Date.now()).slice(-13)}` });
    students.push(g);
    await enroll(g, w.groupId);
    await payMonth(g, M0);
    await drain([g]);
    expect((await lmsRows([g]))[0]).toMatchObject({ status: 'no_account' });
    // without a contradiction the guardian's account is used
    await pool.query('update students set national_id = null where id = $1', [g]);
    await pool.query("update lms_subscriptions set next_attempt_at = now() where student_id = $1", [g]);
    await drain([g]);
    expect((await lmsRows([g]))[0]).toMatchObject({ status: 'active', accountNumber: '777000111222', accountSource: 'guardian' });
  });

  it('months M and M+1 on one fixed-duration course: adopted (409, ours), shared; voiding M+1 makes no call (production)', async () => {
    await asOwner(() => api.putSettings({ environment: 'production', confirmProduction: true, instanceId: 1001, enabled: true, confirmPendingRevocations: true }));
    await mapCell(grade, null, M0, 9001, 9501);
    await mapCell(grade, null, shiftMonth(M0, 1), 9001, 9501);
    const a = await paidStudent(grade, w, { months: [M0, shiftMonth(M0, 1)] });
    await drain([a.sid]);
    expect(creates()).toHaveLength(1);
    const rows = await lmsRows([a.sid]);
    // the second month waits 130 s: the same (student, course, group) was just created
    expect(rows.map((r) => r['status'])).toEqual(['active', 'pending']);
    await age(rows.map((r) => r['id'] as number), 200);
    fake.lms.advance(200);
    await drain([a.sid]);
    const after = await lmsRows([a.sid]);
    expect(after.map((r) => [r['status'], r['adopted'], r['subscriptionId']])).toEqual([
      ['active', false, rows[0]!['subscriptionId']], ['active', true, rows[0]!['subscriptionId']],
    ]);
    const lifecycle = () => fake.lms.calls.filter((c) => /suspend|remove/.test(c.callname)).length;
    const before = lifecycle();
    await voidPay(a.payments[1]!);
    await drain([a.sid]);
    expect(lifecycle()).toBe(before);
    expect((await lmsRows([a.sid]))[1]).toMatchObject({ status: 'removed', statusReason: 'shared', desired: false });
  });

  it('a rolling course: a second create within 2 min is deferred; a collapsed create gets a new key; then a real create', async () => {
    await mapCell(grade, null, M0, 9004);
    await mapCell(grade, null, shiftMonth(M0, 1), 9004);
    const a = await paidStudent(grade, w, { months: [M0, shiftMonth(M0, 1)] });
    await drain([a.sid]);
    const rows = await lmsRows([a.sid]);
    expect(rows.map((r) => r['status'])).toEqual(['active', 'pending']);
    // our clock says 200 s passed, the LMS's only a few seconds: it collapses the create into the first one
    await age(rows.map((r) => r['id'] as number), 200);
    await drain([a.sid]);
    const collapsed = (await lmsRows([a.sid]))[1]!;
    expect(collapsed).toMatchObject({ status: 'pending', opSeq: 1, subscriptionId: null });
    expect(fake.lms.callsOf('create_subscription').at(-1)!.replayed).toBe(true);
    fake.lms.advance(300);
    await age(rows.map((r) => r['id'] as number), 200);
    await drain([a.sid]);
    const done = await lmsRows([a.sid]);
    expect(done.map((r) => r['status'])).toEqual(['active', 'active']);
    expect(done[1]!['subscriptionId']).not.toBe(done[0]!['subscriptionId']);
    expect(done[1]!['opKey']).toMatch(/-1$/);
    expect(creates()).toHaveLength(2);
  });

  it('a timed-out create is resent with the same key: exactly one subscription', async () => {
    const a = await paidStudent(grade, w);
    fake.lms.faults.push({ callname: 'create_subscription', mode: 'timeout', applied: true });
    await drain([a.sid]);
    const [row] = await lmsRows([a.sid]);
    expect(row).toMatchObject({ status: 'pending', inDoubt: true, attempts: 1, op: 'create' });
    expect(fake.lms.subscriptions.size).toBe(1);
    await pool.query('update lms_subscriptions set next_attempt_at = now() where id = $1', [row!['id']]);
    await drain([a.sid]);
    const keys = fake.lms.callsOf('create_subscription').map((c) => c.data['idempotency_key']);
    expect(keys).toEqual([row!['opKey'], row!['opKey']]);
    expect(fake.lms.callsOf('create_subscription').at(-1)!.replayed).toBe(true);
    expect((await lmsRows([a.sid]))[0]).toMatchObject({ status: 'active', inDoubt: false });
    expect(fake.lms.subscriptions.size).toBe(1);
  });

  it('a 401 pauses the center with one notification; nothing runs until a probe succeeds', async () => {
    await lmsUsers();
    const a = await paidStudent(grade, w);
    fake.lms.config.secret = 'another-secret';
    const r = await drain([a.sid]);
    expect(r.paused).toBe(true);
    expect(await asOwner(() => api.status())).toMatchObject({ paused: true, pausedReason: 'lms_auth_failed' });
    const n1 = await pool.query(`select count(*)::int as n from notifications where kind = 'lms.sync_failed' and dedupe_key = $1`, [`lms-paused:${cairoToday()}`]);
    expect(n1.rows[0]!.n).toBe(1);
    const calls = fake.lms.calls.length;
    expect((await drain([a.sid])).skipped).toBe('paused');
    expect(fake.lms.calls.length).toBe(calls);
    expect((await drain([a.sid], { probe: true })).paused).toBe(true);
    fake.lms.config.secret = null;
    const ok = await drain([a.sid], { probe: true });
    expect(ok.paused).toBe(false);
    expect((await lmsRows([a.sid]))[0]).toMatchObject({ status: 'active' });
    expect((await asOwner(() => api.status())).paused).toBe(false);
  });

  it('an environment switch freezes the old rows: no call ever touches them', async () => {
    const a = await paidStudent(grade, w);
    await drain([a.sid]);
    const [old] = await lmsRows([a.sid]);
    expect(old).toMatchObject({ environment: 'test', status: 'active' });
    // the old scope still owes the LMS a revocation? the switch needs a confirmation (the rows stay as they are)
    await asOwner(() => api.putSettings({ environment: 'production', confirmProduction: true, instanceId: 1002, enabled: true, confirmPendingRevocations: true }));
    await voidPay(a.payments[0]!);
    await drain([a.sid]);
    expect(fake.lms.calls.filter((c) => c.data['subscription_id'] === old!['subscriptionId'] && c.callname !== 'create_subscription')).toEqual([]);
    expect((await lmsRows([a.sid])).find((r) => r['id'] === old!['id'])).toMatchObject({ status: 'active', environment: 'test' });
  });

  it('two drains at once work each row once', async () => {
    const list = [await paidStudent(grade, w), await paidStudent(grade, w), await paidStudent(grade, w)];
    const ids = list.map((x) => x.sid);
    // reconcile first (one transaction per pair), then two workers race for the rows
    const settings = await loadSettingsRow();
    await asOwner(() => reconcileQueued(conn, settings, { studentIds: ids, offGraceSec: 0 }));
    await Promise.all([drain(ids), drain(ids)]);
    expect(creates()).toHaveLength(3);
    expect((await lmsRows(ids)).every((r) => r['status'] === 'active')).toBe(true);
  });

  it('release, close and cancel paths reach the queue (trigger) and take the subscription back', async () => {
    // a 100% discounted month: settled without money, released by deleting the enrollment
    const acct = account();
    const s1 = await mkStudent({ gradeId: grade, phone: acct.phone });
    students.push(s1);
    const e1 = await enroll(s1, w.groupId, { discountPercent: 100 });
    await drain([s1]);
    expect((await lmsRows([s1]))[0]).toMatchObject({ status: 'active' });
    await inTx((tx) => releaseEnrollmentBilling(tx, [e1]));
    await drain([s1]);
    expect((await lmsRows([s1]))[0]).toMatchObject({ status: 'removed', desired: false });

    // a paid month after the group's new end: cancelled, money to credit
    const wEnd = await mkWorld(grade);
    const acct2 = account();
    const s2 = await mkStudent({ gradeId: grade, phone: acct2.phone });
    students.push(s2);
    await enroll(s2, wEnd.groupId);
    await payMonth(s2, M0);
    await drain([s2]);
    await inTx((tx) => closeBillingAfter(tx, { groupId: wEnd.groupId, after: shiftMonth(M0, -1) }));
    await drain([s2]);
    expect((await lmsRows([s2]))[0]).toMatchObject({ desired: false, status: 'removed' });

    // a withdrawal closes the plan from this month
    const wW = await mkWorld(grade);
    const acct3 = account();
    const s3 = await mkStudent({ gradeId: grade, phone: acct3.phone });
    students.push(s3);
    const e3 = await enroll(s3, wW.groupId);
    await payMonth(s3, M0);
    await drain([s3]);
    await inTx((tx) => closeEnrollmentPlans(tx, e3, M0));
    await drain([s3]);
    expect((await lmsRows([s3]))[0]).toMatchObject({ desired: false, status: 'removed' });
  });

  it('a student with LMS rows cannot be deleted (409 in_use, archive instead)', async () => {
    const sid = await mkStudent({ gradeId: grade });
    students.push(sid);
    await pool.query(`insert into lms_subscriptions (student_id, period_month, environment, instance_id, slot_key, status, desired)
      values ($1, $2, 'test', 1001, 'g1', 'removed', false)`, [sid, M0]);
    expect(await failure(asOwner(() => new EngineService().bulk('student', { action: 'delete', ids: [sid] })))).toMatchObject({ status: 409, code: 'in_use' });
  });

  it('the secret never reaches the logs, the events, the rows or the notifications', async () => {
    const out: string[] = [];
    const spy = (stream: NodeJS.WriteStream) => {
      const orig = stream.write.bind(stream);
      stream.write = ((chunk: unknown, ...rest: unknown[]) => {
        out.push(String(chunk));
        return (orig as (...a: unknown[]) => boolean)(chunk, ...rest);
      }) as typeof stream.write;
      return () => {
        stream.write = orig as typeof stream.write;
      };
    };
    const undo = [spy(process.stdout), spy(process.stderr)];
    try {
      const a = await paidStudent(grade, w);
      fake.lms.faults.push({ callname: 'create_subscription', mode: 'http' });
      await drain([a.sid]);
      await pool.query('update lms_subscriptions set next_attempt_at = now() where student_id = $1', [a.sid]);
      await drain([a.sid]);
      await asOwner(() => api.test({ secret: 'wrong-secret' }));
    } finally {
      for (const u of undo) u();
    }
    expect(out.join('')).not.toContain(SECRET);
    const dump = await pool.query(`select (select coalesce(json_agg(e), '[]') from lms_events e)::text as e,
      (select coalesce(json_agg(r), '[]') from lms_subscriptions r)::text as r,
      (select coalesce(json_agg(n), '[]') from notifications n where n.kind like 'lms.%')::text as n,
      (select coalesce(json_agg(a), '[]') from audit_log a where a.model like 'lms-%')::text as a`);
    expect(JSON.stringify(dump.rows[0])).not.toContain(SECRET);
  });
});

describe.skipIf(!ready)('LMS review fixes: money safety', () => {
  let grade = 0;
  let w: World;

  beforeAll(async () => {
    if (!ready) return;
    grade = await mkGrade();
    w = await mkWorld(grade);
  });

  beforeEach(async () => {
    if (!ready) return;
    await configure();
    await mapCell(grade, null, M0, 9001, 9501);
  });

  const due = (ids: readonly number[]) => pool.query('update lms_subscriptions set next_attempt_at = now(), locked_until = null where id = any($1::int[])', [ids]);
  const one = async (sid: number) => (await lmsRows([sid]))[0]!;
  const notified = async (key: string) => ((await pool.query('select count(*)::int as n from notifications where dedupe_key = $1', [key])).rows[0] as { n: number }).n;

  it('MUST 1: answers before the LMS ledger (401, JSON-RPC error, 400) never clear the doubt or change the key: one subscription', async () => {
    const a = await paidStudent(grade, w);
    fake.lms.faults.push({ callname: 'create_subscription', mode: 'timeout', applied: true });
    await drain([a.sid]);
    const first = await one(a.sid);
    expect(first).toMatchObject({ status: 'pending', inDoubt: true, opSeq: 0 });
    const key = first['opKey'];
    expect(fake.lms.subscriptions.size).toBe(1);

    // the resend meets a credentials refusal (answered before the ledger): paused, still in doubt, same key
    fake.lms.config.secret = 'another-secret';
    await due([first['id'] as number]);
    expect((await drain([a.sid])).paused).toBe(true);
    expect(await one(a.sid)).toMatchObject({ inDoubt: true, opSeq: 0, opKey: key });
    fake.lms.config.secret = null;
    // a JSON-RPC error, then a gateway 400
    fake.lms.faults.push({ callname: 'create_subscription', mode: 'rpc' });
    await drain([a.sid], { probe: true });
    expect(await one(a.sid)).toMatchObject({ inDoubt: true, opSeq: 0, opKey: key, lastCode: 'rpc' });
    fake.lms.faults.push({ callname: 'create_subscription', mode: 'answer', code: 400, message: 'Invalid request.' });
    await due([first['id'] as number]);
    const r400 = await drain([a.sid]);
    expect(await one(a.sid)).toMatchObject({ inDoubt: true, opSeq: 0, opKey: key, lastCode: '400' });
    // the drain says when the row falls due again (the idle-center wake-up)
    expect(r400.nextDueInMs!).toBeGreaterThan(0);
    await due([first['id'] as number]);
    await drain([a.sid]);
    expect(await one(a.sid)).toMatchObject({ status: 'active', inDoubt: false, opKey: key });
    expect(fake.lms.subscriptions.size).toBe(1);
    expect(new Set(fake.lms.callsOf('create_subscription').map((c) => c.data['idempotency_key']))).toEqual(new Set([key]));
  });

  it('MUST 2: a create in doubt for more than 20 h is not resent; a confirmed retry under 24 h resends the same key', async () => {
    const a = await paidStudent(grade, w);
    fake.lms.faults.push({ callname: 'create_subscription', mode: 'timeout', applied: true });
    await drain([a.sid]);
    const row = await one(a.sid);
    await pool.query("update lms_subscriptions set doubt_since = now() - interval '21 hours', next_attempt_at = now() where id = $1", [row['id']]);
    const calls = fake.lms.callsOf('create_subscription').length;
    await drain([a.sid]);
    expect(await one(a.sid)).toMatchObject({ status: 'failed', statusReason: 'in_doubt_expired', inDoubt: true, opKey: row['opKey'] });
    expect(fake.lms.callsOf('create_subscription')).toHaveLength(calls);
    expect(await notified(`lms-sync-failed:${row['id']}:${cairoToday()}`)).toBe(1);
    const sec = roleUser(['secretary']);
    expect(await failure(as(sec, () => api.retry(row['id'] as number, {})))).toMatchObject({ status: 409, code: 'lms_confirm_in_doubt' });
    await as(sec, () => api.retry(row['id'] as number, { confirmInDoubt: true }));
    await drain([a.sid]);
    expect(await one(a.sid)).toMatchObject({ status: 'active', inDoubt: false, opKey: row['opKey'] });
    expect(fake.lms.subscriptions.size).toBe(1);
    expect(fake.lms.callsOf('create_subscription').at(-1)!.replayed).toBe(true);
  });

  it('MUST 3: a remove that keeps failing never stops (same key, slower), is retryable by staff, and is told once after a day', async () => {
    const a = await paidStudent(grade, w);
    await drain([a.sid]);
    await voidPay(a.payments[0]!);
    fake.lms.faults.push({ callname: 'remove_subscription', mode: 'http', times: 100 });
    const id = (await one(a.sid))['id'] as number;
    for (let i = 0; i < 11; i++) {
      await due([id]);
      await drain([a.sid]);
    }
    const stuck = await one(a.sid);
    expect(stuck).toMatchObject({ status: 'removing', desired: false, inDoubt: true, attempts: 11 });
    // every attempt carried the same key (the LMS never saw them: HTTP 502 from a proxy)
    const keys = await pool.query("select distinct op_key from lms_events where row_id = $1 and op = 'remove_subscription'", [id]);
    expect(keys.rows).toEqual([{ op_key: stuck['opKey'] }]);
    const next = new Date(stuck['nextAttemptAt'] as string).getTime() - Date.now();
    expect(next).toBeGreaterThan(5 * 3_600_000);
    // staff may retry it (the web shows the action)
    const tab = await as(roleUser(['secretary']), () => api.student(a.sid));
    expect(tab.rows[0]).toMatchObject({ canRetry: true, status: 'removing' });
    // failing for more than a day: told once
    await pool.query("update lms_subscriptions set doubt_since = now() - interval '25 hours' where id = $1", [id]);
    for (let i = 0; i < 2; i++) {
      await due([id]);
      await drain([a.sid]);
    }
    expect(await notified(`lms-stuck:${id}:${stuck['opKey']}`)).toBe(1);
    // the LMS answers again: a staff retry finishes it with the same key
    fake.lms.faults = [];
    await as(roleUser(['secretary']), () => api.retry(id, {}));
    await drain([a.sid]);
    expect(await one(a.sid)).toMatchObject({ status: 'removed', inDoubt: false, opKey: stuck['opKey'] });
  });

  it('MUST 3 / SHOULD 14: a lifecycle 400 stops after the schedule (failed, told); the daily pass re-arms a revocation without a next attempt', async () => {
    const a = await paidStudent(grade, w);
    await drain([a.sid]);
    await voidPay(a.payments[0]!);
    fake.lms.faults.push({ callname: 'remove_subscription', mode: 'answer', code: 400, message: 'Invalid request.', times: 100 });
    const id = (await one(a.sid))['id'] as number;
    for (let i = 0; i < 10; i++) {
      await due([id]);
      await drain([a.sid]);
    }
    expect(await one(a.sid)).toMatchObject({ status: 'failed', statusReason: 'lms_rejected', inDoubt: false });
    expect(await notified(`lms-sync-failed:${id}:${cairoToday()}`)).toBe(1);
    fake.lms.faults = [];
    await as(roleUser(['secretary']), () => api.retry(id, {}));
    expect(await one(a.sid)).toMatchObject({ status: 'removing' });
    await drain([a.sid]);
    expect(await one(a.sid)).toMatchObject({ status: 'removed' });

    // a revocation that lost its next attempt
    const b = await paidStudent(grade, w);
    await drain([b.sid]);
    await voidPay(b.payments[0]!);
    await drain([b.sid], { offGraceSec: 3600 });
    const rb = await one(b.sid);
    expect(rb).toMatchObject({ status: 'removing', desired: false });
    await pool.query('update lms_subscriptions set next_attempt_at = null where id = $1', [rb['id']]);
    const daily = await asOwner(() => lmsDaily(conn, TENANT, cairoToday()));
    expect(daily.rearmed).toBeGreaterThanOrEqual(1);
    expect((await one(b.sid))['nextAttemptAt']).not.toBeNull();
    await drain([b.sid]);
    expect(await one(b.sid)).toMatchObject({ status: 'removed' });
  });

  it('MUST 4: siblings on one guardian mobile never share an auto-matched account; a duplicate manual number needs force', async () => {
    const guardian = `+2011${String(Date.now()).slice(-8)}`;
    const nid = `2${String(Date.now()).slice(-13)}`;
    const acct = `77${String(Date.now()).slice(-9)}`;
    fake.lms.seedAccounts({ phone: guardian, accountNumber: acct, nid });
    const mk = async (o: { nationalId?: string | null } = {}) => {
      const sid = await mkStudent({ gradeId: grade, guardianPhone: guardian, nationalId: o.nationalId ?? null });
      students.push(sid);
      await enroll(sid, w.groupId);
      await payMonth(sid, M0);
      return sid;
    };
    const s1 = await mk();
    const s2 = await mk();
    await drain([s1, s2]);
    expect((await lmsRows([s1, s2])).map((r) => [r['status'], r['statusReason']])).toEqual([['ambiguous', 'shared_phone'], ['ambiguous', 'shared_phone']]);
    expect(creates()).toHaveLength(0);
    // the national ID tells s1's account apart; then the account is s1's, and s2 waits for its own
    await pool.query('update students set national_id = $2 where id = $1', [s1, nid]);
    await due((await lmsRows([s1, s2])).map((r) => r['id'] as number));
    await drain([s1, s2]);
    expect((await lmsRows([s1])).map((r) => [r['status'], r['accountNumber'], r['accountSource']])).toEqual([['active', acct, 'nid']]);
    expect((await lmsRows([s2])).map((r) => [r['status'], r['statusReason']])).toEqual([['ambiguous', 'account_in_use']]);
    const sec = roleUser(['secretary']);
    expect(await failure(as(sec, () => api.account(s2, { accountNumber: acct })))).toMatchObject({ status: 409, code: 'lms_account_in_use', details: { studentIds: [s1] } });
    expect(await as(sec, () => api.account(s2, { accountNumber: acct, force: true }))).toMatchObject({ manualAccountNumber: acct });
    const forced = await pool.query("select changes from audit_log where model = 'lms-student-account' and record_id = $1 order by id desc limit 1", [s2]);
    expect(forced.rows[0]!.changes).toMatchObject({ forced: true });
  });

  it('MUST 4: a release never takes a subscription another student on the same account relies on (production)', async () => {
    await asOwner(() => api.putSettings({ environment: 'production', confirmProduction: true, instanceId: 1001, enabled: true, confirmPendingRevocations: true }));
    await mapCell(grade, null, M0, 9001, 9501);
    const acct = `78${String(Date.now()).slice(-9)}`;
    fake.lms.seedAccounts({ accountNumber: acct });
    const sec = roleUser(['secretary']);
    const mk = async (force: boolean) => {
      const sid = await mkStudent({ gradeId: grade });
      students.push(sid);
      await as(sec, () => api.account(sid, { accountNumber: acct, force }));
      await enroll(sid, w.groupId);
      return { sid, pay: await payMonth(sid, M0) };
    };
    const a = await mk(false);
    const b = await mk(true);
    await drain([a.sid, b.sid]);
    const rows1 = await lmsRows([a.sid, b.sid]);
    // the second create of one account + course + group waits 130 s, then the LMS names our subscription
    expect(rows1.map((r) => r['status']).sort()).toEqual(['active', 'pending']);
    await age(rows1.map((r) => r['id'] as number), 200);
    fake.lms.advance(200);
    await drain([a.sid, b.sid]);
    const rows2 = await lmsRows([a.sid, b.sid]);
    expect(rows2.map((r) => r['status'])).toEqual(['active', 'active']);
    expect(rows2[0]!['subscriptionId']).toBe(rows2[1]!['subscriptionId']);
    const lifecycle = () => fake.lms.calls.filter((c) => /suspend|remove/.test(c.callname)).length;
    const before = lifecycle();
    await voidPay(b.pay);
    await drain([a.sid, b.sid]);
    expect(lifecycle()).toBe(before);
    expect((await lmsRows([b.sid]))[0]).toMatchObject({ status: 'removed', statusReason: 'shared' });
  });

  it('SHOULD 5: a saved secret that no longer opens pauses the center (told once); saving the keys again resumes', async () => {
    const a = await paidStudent(grade, w);
    await pool.query("update lms_settings set secret_enc = 'v1.00000000.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAA.AAAA' where id = 1");
    for (let i = 0; i < 2; i++) expect(await drain([a.sid])).toMatchObject({ paused: true, skipped: 'secret_unreadable' });
    expect(await asOwner(() => api.status())).toMatchObject({ paused: true, pausedReason: 'lms_secret_unreadable' });
    const at = (await pool.query<{ secret_updated_at: Date }>('select secret_updated_at from lms_settings where id = 1')).rows[0]!.secret_updated_at;
    expect(await notified(`lms-secret-unreadable:${new Date(at).getTime()}`)).toBe(1);
    expect(creates()).toHaveLength(0);
    await configure();
    expect((await asOwner(() => api.status())).paused).toBe(false);
    await drain([a.sid]);
    expect(await one(a.sid)).toMatchObject({ status: 'active' });
  });

  it('SHOULD 6: switching the scope with revocations pending needs a confirmation; disabled, revocations still run', async () => {
    const a = await paidStudent(grade, w);
    await drain([a.sid]);
    await voidPay(a.payments[0]!);
    await drain([a.sid], { offGraceSec: 3600 });
    expect(await one(a.sid)).toMatchObject({ status: 'removing' });
    const refused = await failure(asOwner(() => api.putSettings({ instanceId: 1002 })));
    expect(refused).toMatchObject({ status: 409, code: 'lms_pending_revocations' });
    expect((refused.details as { count: number }).count).toBeGreaterThanOrEqual(1);
    await asOwner(() => api.putSettings({ enabled: false }));
    await due([(await one(a.sid))['id'] as number]);
    const r = await drain([a.sid]);
    expect(r.skipped).toBeNull();
    expect(await one(a.sid)).toMatchObject({ status: 'removed' });
    // a paid month while disabled is not created
    const b = await paidStudent(grade, w);
    await drain([b.sid]);
    expect(await lmsRows([b.sid])).toEqual([]);
  });

  it('SHOULD 7: a lifecycle 404 is failed (attention), never removed; another developer account never touches the subscription', async () => {
    const a = await paidStudent(grade, w);
    await drain([a.sid]);
    const row = await one(a.sid);
    fake.lms.subscriptions.get(row['subscriptionId'] as number)!.removed = true;
    await voidPay(a.payments[0]!);
    await drain([a.sid]);
    expect(await one(a.sid)).toMatchObject({ status: 'failed', statusReason: 'not_found_on_lms', subscriptionId: row['subscriptionId'] });
    expect(await notified(`lms-sync-failed:${row['id']}:${cairoToday()}`)).toBe(1);

    const b = await paidStudent(grade, w);
    await drain([b.sid]);
    await asOwner(() => api.putSettings({ publicKey: 'pk_lmsdev_anotheraccount0001' }));
    const removes = fake.lms.callsOf('remove_subscription').length;
    await voidPay(b.payments[0]!);
    await drain([b.sid]);
    expect(await one(b.sid)).toMatchObject({ status: 'failed', statusReason: 'key_changed' });
    expect(fake.lms.callsOf('remove_subscription')).toHaveLength(removes);
  });

  it('N1: the next wake-up uses the claim filters (disabled: revocations only; leased rows from their lease end); no busy loop', async () => {
    // a revocation due in an hour, and — while disabled — a paid suspended month whose unsuspend is "due" but never claimed
    const rev = await paidStudent(grade, w);
    await drain([rev.sid]);
    await voidPay(rev.payments[0]!);
    await drain([rev.sid], { offGraceSec: 3600 });
    expect(await one(rev.sid)).toMatchObject({ status: 'removing' });
    const sus = await paidStudent(grade, w);
    await drain([sus.sid]);
    await asOwner(() => api.putSettings({ enabled: false }));
    await pool.query("update lms_subscriptions set status = 'suspended', desired = true, next_attempt_at = now() - interval '1 minute' where student_id = $1", [sus.sid]);
    const r = await drain([rev.sid, sus.sid]);
    expect(r.skipped).toBeNull();
    expect(r.nextDueInMs!).toBeGreaterThan(3_000_000);
    expect(await one(sus.sid)).toMatchObject({ status: 'suspended', desired: true });
    await configure();

    // a row leased by another drain for 2 more minutes: due from the lease end, not now
    const leased = await paidStudent(grade, w);
    await drain([leased.sid]);
    await pool.query("update lms_subscriptions set next_attempt_at = now() - interval '1 minute', locked_until = now() + interval '2 minutes', lock_token = 'other' where student_id = $1", [leased.sid]);
    const r2 = await drain([leased.sid]);
    expect(r2.processed).toBe(0);
    expect(r2.nextDueInMs!).toBeGreaterThan(100_000);
    await pool.query("update lms_subscriptions set locked_until = null, lock_token = null, next_attempt_at = null where student_id = $1", [leased.sid]);
  });

  it('N1: a queue pair whose reconcile keeps failing is pushed back (backoff) and the drain never asks for an immediate wake-up', async () => {
    const a = await paidStudent(grade, w);
    // another transaction holds the student (a long money movement): reconcile gives up after 5 s
    const blocker = await pool.connect();
    try {
      await blocker.query('begin');
      await blocker.query('select id from students where id = $1 for update', [a.sid]);
      const r = await drain([a.sid]);
      expect(r.reconciled).toBe(0);
      expect(r.nextDueInMs!).toBeGreaterThanOrEqual(NO_PROGRESS_MIN_MS - 1_000);
      const q = await pool.query("select due_at > now() + interval '20 seconds' as later from lms_queue where student_id = $1", [a.sid]);
      expect(q.rows).toEqual([{ later: true }]);
    } finally {
      await blocker.query('rollback');
      blocker.release();
    }
    await pool.query('update lms_queue set due_at = now() where student_id = $1', [a.sid]);
    await drain([a.sid]);
    expect(await one(a.sid)).toMatchObject({ status: 'active' });
  }, 20_000);

  it('N2: a suspended row failed with key_changed is not retryable under the other keys; with its keys back the retry unsuspends (never a local active)', async () => {
    const a = await paidStudent(grade, w);
    await drain([a.sid]);
    const id = (await one(a.sid))['id'] as number;
    await pool.query("update lms_subscriptions set subscribed_at = now() - interval '9 days' where id = $1", [id]);
    await voidPay(a.payments[0]!);
    await drain([a.sid]);
    expect(await one(a.sid)).toMatchObject({ status: 'suspended', desired: false });
    // another developer account, then the month is paid again
    await asOwner(() => api.putSettings({ publicKey: 'pk_lmsdev_anotheraccount0002' }));
    await payMonth(a.sid, M0);
    await drain([a.sid]);
    expect(await one(a.sid)).toMatchObject({ status: 'failed', statusReason: 'key_changed', desired: true });
    const sec = roleUser(['secretary']);
    expect((await as(sec, () => api.student(a.sid))).rows[0]).toMatchObject({ canRetry: false });
    expect(await failure(as(sec, () => api.retry(id, {})))).toMatchObject({ status: 409, code: 'lms_key_changed' });
    expect(await as(sec, () => api.retryMany({ ids: [id] }))).toEqual({ queued: 0, skipped: 1 });
    // the previous keys again: the retry restores the live status (suspended) and the worker unsuspends
    await configure();
    expect(await as(sec, () => api.retry(id, {}))).toMatchObject({ status: 'suspended', canRetry: true });
    await age([id], 200);
    const unsuspends = fake.lms.callsOf('unsuspend_subscription').length;
    await drain([a.sid]);
    expect(fake.lms.callsOf('unsuspend_subscription')).toHaveLength(unsuspends + 1);
    expect(await one(a.sid)).toMatchObject({ status: 'active' });
  });

  it('minor: an in-doubt remove resent after the LMS forgot its key (404) is removed; unpaid conflict rows never block a scope switch', async () => {
    const a = await paidStudent(grade, w);
    await drain([a.sid]);
    await voidPay(a.payments[0]!);
    fake.lms.faults.push({ callname: 'remove_subscription', mode: 'timeout', applied: true });
    await drain([a.sid]);
    const row = await one(a.sid);
    expect(row).toMatchObject({ inDoubt: true, op: 'remove' });
    // 25 h later: the LMS no longer replays the key, and the subscription is gone (404)
    fake.lms.advance(25 * 3600);
    await pool.query("update lms_subscriptions set doubt_since = now() - interval '25 hours', next_attempt_at = now() where id = $1", [row['id']]);
    await drain([a.sid]);
    expect(await one(a.sid)).toMatchObject({ status: 'removed', inDoubt: false });

    // the scope switch guard counts revocations and writes in doubt only, not unpaid conflict rows
    const c = await mkStudent({ gradeId: grade });
    students.push(c);
    await pool.query(`update lms_subscriptions set in_doubt = false where in_doubt and environment = 'test' and instance_id = 1001`);
    await pool.query(`update lms_subscriptions set status = 'removed' where environment = 'test' and instance_id = 1001 and not desired and status in ('active', 'removing')`);
    await pool.query(`insert into lms_subscriptions (student_id, period_month, environment, instance_id, slot_key, status, desired)
      values ($1, $2, 'test', 1001, 'g1', 'conflict', false)`, [c, M0]);
    await expect(asOwner(() => api.putSettings({ instanceId: 1002 }))).resolves.toMatchObject({ instanceId: 1002 });
  });

  it('SHOULD 12: rows of a frozen scope are never claimed', async () => {
    const sid = await mkStudent({ gradeId: grade });
    students.push(sid);
    const r = await pool.query<{ id: number }>(`insert into lms_subscriptions (student_id, period_month, environment, instance_id, slot_key, status, desired,
      subscription_id, next_attempt_at) values ($1, $2, 'production', 4242, 'g1', 'active', false, 9999, now() - interval '1 minute') returning id`, [sid, M0]);
    await drain([sid]);
    const after = await pool.query('select status, locked_until, next_attempt_at < now() as due from lms_subscriptions where id = $1', [r.rows[0]!.id]);
    expect(after.rows[0]).toEqual({ status: 'active', locked_until: null, due: true });
    expect(fake.lms.callsOf('remove_subscription').filter((c) => c.data['subscription_id'] === 9999)).toEqual([]);
  });
});

async function loadSettingsRow() {
  return loadSettings(conn);
}

/** A secretary and a teacher-limited user who also holds lms:sync (custom role), both active. */
async function lmsUsers(): Promise<{ secretary: number; teacher: number }> {
  for (const r of SEEDED_ROLES) {
    await pool.query('insert into roles (key, name_ar, name_en, permissions, is_system) values ($1, $2, $3, $4, true) on conflict (key) do nothing', [r.key, r.nameAr, r.nameEn, r.permissions]);
  }
  await pool.query(`insert into roles (key, name_ar, name_en, permissions, is_system) values ('lms-sync-custom', 'متابعة المنصة', 'LMS follow-up', '{lms:sync}', false)
    on conflict (key) do nothing`);
  const user = async (login: string, roles: string[]) => {
    const r = await pool.query<{ id: number }>(`insert into users (name, login, password_hash, is_owner, active) values ($1, $1, 'x', false, true)
      on conflict (login) do update set active = true returning id`, [login]);
    const id = r.rows[0]!.id;
    await pool.query('insert into user_roles (user_id, role_id) select $1, id from roles where key = any($2::text[]) on conflict do nothing', [id, roles]);
    return id;
  };
  return { secretary: await user(`lms-sec-${NAME}`, ['secretary']), teacher: await user(`lms-teacher-${NAME}`, ['teacher', 'lms-sync-custom']) };
}

describe.skipIf(!ready)('LMS wake-ups and sweep check', () => {
  afterAll(() => {
    registerLmsDrainer((d, t) => drainCenter(d, t));
    setLmsWakeEnabled(null);
    resetLmsWakeForTests();
  });

  it('lmsWake is debounced per center and runs the drain on a short pool of its own; off under tests by default', async () => {
    await configure();
    const seen: number[] = [];
    registerLmsDrainer(async (_d, t) => {
      seen.push(t.id);
      await new Promise((r) => setTimeout(r, 50));
    });
    lmsWake(TENANT);
    await new Promise((r) => setTimeout(r, WAKE_DEBOUNCE_MS + 300));
    expect(seen).toEqual([]); // vitest: wake-ups are off
    setLmsWakeEnabled(true);
    noteEnabled(TENANT.id, true);
    lmsWake(TENANT);
    lmsWake(TENANT);
    lmsWake(TENANT);
    await new Promise((r) => setTimeout(r, WAKE_DEBOUNCE_MS + 600));
    expect(seen).toEqual([TENANT.id]);
    // the drain says when its next row falls due: the center is woken then, even when nobody uses it
    registerLmsDrainer(async (_d, t) => {
      seen.push(t.id);
      return { nextDueInMs: seen.length < 3 ? 1_200 : null };
    });
    lmsWake(TENANT);
    await new Promise((r) => setTimeout(r, WAKE_DEBOUNCE_MS + 400));
    expect(seen).toEqual([TENANT.id, TENANT.id]);
    expect(scheduledWakeAt(TENANT.id)).toBeGreaterThan(Date.now());
    await new Promise((r) => setTimeout(r, 1_800));
    expect(seen).toEqual([TENANT.id, TENANT.id, TENANT.id]);
    expect(scheduledWakeAt(TENANT.id)).toBeNull();
  }, 15_000);

  it('the sweep only drains a center with due work', async () => {
    await configure();
    const sid = await mkStudent({ gradeId });
    students.push(sid);
    await pool.query("delete from lms_queue where due_at <= now() and student_id = $1", [sid]);
    await pool.query("insert into lms_queue (student_id, period_month) values ($1, $2) on conflict do nothing", [sid, M0]);
    expect(await hasLmsWork(conn)).toBe(true);
  });
});
