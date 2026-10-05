/**
 * Shared setup of the LMS integration spec (lms.int.spec.ts): the local tenant DB (ECMS_LMS_TEST_DB, else
 * ECMS_DOMAIN_TEST_DB, else 'a4'; `scripts/dev-tenant-db.sh <name>`), a request context for a test tenant, the
 * in-process fake LMS as the transport, a test secret box, and small builders. lms_settings is a singleton shared by
 * every spec on the database, so everything that changes it lives in ONE spec file (vitest runs files in parallel).
 */
import '../core/test-env.js';
import { randomBytes } from 'node:crypto';
import { drizzle } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import { SEEDED_ROLES } from '@ecms/shared';
import { createSecretBox, setSecretBoxForTests } from '../../src/core/crypto/secret-box.js';
import { runInTx, runWithContext, type AuthUser, type ReqCtx } from '../../src/core/tenancy/tenant-context.js';
import { latestSchemaVersion } from '../../src/db/migrator.js';
import { pg } from '../../src/db/pg.js';
import * as platformSchema from '../../src/db/platform.schema.js';
import type { PlatformDb, TenantConn, TenantRecord } from '../../src/db/types.js';
import { pgArray } from '../../src/modules/billing/sql.js';
import { registerDomainHooks } from '../../src/modules/groups/domain-hooks.js';
import { setLmsFetchForTests } from '../../src/modules/lms/lms-runtime.js';
import { withNotificationsSuppressed } from '../../src/modules/notifications/bus.js';
import { devTenantDb, testOwner } from '../helpers/tenant-ctx.js';
import { fakeLms, type InProcessFake } from './fake-lms.js';

export const NAME = process.env['ECMS_LMS_TEST_DB'] ?? process.env['ECMS_DOMAIN_TEST_DB'] ?? 'a4';
export const { db, pool } = devTenantDb(NAME);
export const ready = await pool.query('select 1 from lms_subscriptions limit 1').then(() => true, () => false);
if (ready) registerDomainHooks();

export const RUN = `${Date.now().toString(36)}${Math.floor(Math.random() * 1000)}`;
export const TENANT = {
  id: 9_101, slug: 'lms-test', nameAr: 'مركز اختبار المنصة', dbName: `ecms_t_${NAME}`, status: 'active', schemaVersion: latestSchemaVersion('tenant'),
} as TenantRecord;

/** The test's LMS keys (fake: any pk_lmsdev_ key with any secret except 'wrong-secret'). */
export const PUBLIC_KEY = 'pk_lmsdev_test0123456789abcd';
export const SECRET = `sk-lms-${randomBytes(12).toString('hex')}`;

const platformPool = new pg.Pool({ host: 'localhost', port: 5433, user: 'ecms_app', password: 'ecms_dev_pw', database: 'ecms_platform', max: 1 });
const platformDbHandle = drizzle({ client: platformPool, schema: platformSchema, casing: 'snake_case' }) as PlatformDb;

export async function closeAll(): Promise<void> {
  await pool.end();
  await platformPool.end();
}

/** Run `fn` as `user` in the test tenant's request context. */
export function as<T>(user: AuthUser, fn: () => Promise<T>): Promise<T> {
  const c: ReqCtx = { kind: 'tenant', tenant: TENANT, db, platformDb: platformDbHandle, user, lang: 'ar', host: 'lms-test.ecms.localhost', ip: '127.0.0.1' };
  // async: a handler that throws synchronously (an access check) still gives a rejected promise
  return runWithContext(c, async () => fn());
}
export const asOwner = <T>(fn: () => Promise<T>): Promise<T> => as(testOwner, fn);
/**
 * A transaction as the owner, with the domain's own notifications suppressed (payment.collected, seats…): on the shared
 * database they would reach other specs' users. LMS notifications are delivered by the worker directly (not suppressed).
 */
export const inTx = <T>(fn: (tx: TenantConn) => Promise<T>): Promise<T> => asOwner(() => withNotificationsSuppressed(() => runInTx(fn)));

/** A user of seeded roles (in memory only; `extra` adds permissions). */
export function roleUser(roles: string[], extra: string[] = [], id = 99_001): AuthUser {
  const perms = new Set(roles.flatMap((k) => SEEDED_ROLES.find((r) => r.key === k)?.permissions ?? []));
  for (const p of extra) perms.add(p);
  return { id, name: roles.join('+'), kind: 'tenant', isOwner: false, roles, perms, teacherId: roles.includes('teacher') ? 1 : null, tokenVersion: 0 };
}

/** Status + API error code of a rejected call. */
export async function failure(p: Promise<unknown>): Promise<{ status?: number; code?: string; details?: unknown }> {
  try {
    await p;
  } catch (e) {
    const ex = e as { getStatus?: () => number; getResponse?: () => { code?: string; details?: unknown } };
    if (!ex.getStatus) throw e;
    return { status: ex.getStatus(), code: ex.getResponse?.()?.code, details: ex.getResponse?.()?.details };
  }
  throw new Error('expected a failure');
}

/** The fake LMS as the transport of every client, and a fresh secret box key. */
export function installFake(): InProcessFake {
  const f = fakeLms();
  setLmsFetchForTests(f.fetch);
  setSecretBoxForTests(createSecretBox(randomBytes(32).toString('base64')));
  return f;
}

export function uninstallFake(): void {
  setLmsFetchForTests(null);
  setSecretBoxForTests(null);
}

let seq = 0;
export const tag = (): string => `${RUN}${++seq}`;

/** A grade of its own (other specs share the database). */
export async function mkGrade(): Promise<number> {
  const r = await pool.query<{ id: number }>("insert into grades (stage, name_ar, short_ar, sequence) values ('secondary', $1, $1, 900) returning id", [`صف المنصة ${tag()}`]);
  return r.rows[0]!.id;
}

export async function mkSubject(): Promise<number> {
  const t = tag();
  const r = await pool.query<{ id: number }>('insert into subjects (name_ar, code) values ($1, $2) returning id', [`مادة المنصة ${t}`, `LMS${t}`]);
  return r.rows[0]!.id;
}

export async function mkStudent(o: { gradeId?: number | null; phone?: string | null; guardianPhone?: string | null; nationalId?: string | null } = {}): Promise<number> {
  const t = tag();
  // national IDs are unique: an earlier run's student gives it up
  if (o.nationalId) await pool.query('update students set national_id = null where national_id = $1', [o.nationalId]);
  const r = await pool.query<{ id: number }>(
    'insert into students (code, name_ar, name_en, grade_id, phone, guardian_phone, national_id) values ($1, $2, $3, $4, $5, $6, $7) returning id',
    [`LMS${t}`, `طالب المنصة ${t}`, `LMS student ${t}`, o.gradeId ?? null, o.phone ?? null, o.guardianPhone ?? null, o.nationalId ?? null],
  );
  return r.rows[0]!.id;
}

/** Rows of some students (any scope), oldest month first. */
export async function lmsRows(studentIds: readonly number[]): Promise<Record<string, unknown>[]> {
  const r = await db.execute(sql`
    select id, student_id as "studentId", period_month as "periodMonth", environment, instance_id as "instanceId", slot_key as "slotKey",
      status, status_reason as "statusReason", desired, subscription_id as "subscriptionId", lms_course_id as "courseId",
      lms_group_id as "groupId", in_doubt as "inDoubt", op, op_key as "opKey", op_seq as "opSeq", attempts, adopted,
      account_number as "accountNumber", account_source as "accountSource", next_attempt_at as "nextAttemptAt", last_code as "lastCode",
      key_fp as "keyFp",
      source_installment_ids as "sources"
    from lms_subscriptions where student_id = any(${pgArray(studentIds)}::int[]) order by student_id, period_month, id`);
  return r.rows as Record<string, unknown>[];
}

/**
 * Remove what a spec created for these students (rows, queue, accounts) and close their open charges: the students
 * stay (installments are kept), but must not pile up in other specs' money-due lists on the shared database. Call
 * with the integration disabled (no trigger work).
 */
export async function cleanupStudents(studentIds: readonly number[]): Promise<void> {
  if (!studentIds.length) return;
  await pool.query("update installments set state = 'cancelled', note = 'lms spec cleanup' where student_id = any($1::int[]) and state = 'open'", [studentIds]);
  await pool.query('delete from lms_subscriptions where student_id = any($1::int[])', [studentIds]);
  await pool.query('delete from lms_queue where student_id = any($1::int[])', [studentIds]);
  await pool.query('delete from lms_student_accounts where student_id = any($1::int[])', [studentIds]);
}
