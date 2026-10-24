/**
 * Review finding 38 against a real tenant DB: `scripts/dev-tenant-db.sh authz` (override with ECMS_AUTHZ_TEST_DB=<name>).
 * Skipped automatically when that database is not reachable.
 *  - bulk 'update' is capped (422 bulk_too_large beyond BULK_PER_RECORD_MAX) so row locks are held briefly;
 *  - models without update hooks are written set-based (one UPDATE + one audit batch, not 2 round trips per row);
 *  - models with update hooks still see every record (update and archive/unarchive), and the audit is batched.
 * `room` has no hooks; this file registers recording hooks on `subject` (each spec file runs in its own worker).
 * A bulk 'update' accepts only `bulkEdit` fields (start-date-replan.spec.ts): to keep these generic paths covered,
 * this file flags room.notes and subject.nameEn in its own worker's registry.
 */
import { afterAll, beforeAll, describe, expect, it, type TestContext } from 'vitest';
import { drizzle } from 'drizzle-orm/node-postgres';
import { MODELS } from '@ecms/shared';
import { pg } from '../../src/db/pg.js';
import * as tenantSchema from '../../src/db/tenant.schema.js';
import type { TenantDb } from '../../src/db/types.js';
import { BULK_PER_RECORD_MAX } from '../../src/registry/dto.js';
import { EngineService } from '../../src/registry/engine.service.js';
import { registerHooks, type Values } from '../../src/registry/hooks.js';
import { withTenant } from '../helpers/tenant-ctx.js';

const DB_NAME = process.env['ECMS_AUTHZ_TEST_DB'] ?? 'authz';
const TAG = `bu${Date.now().toString(36)}`;

const pool = new pg.Pool({ host: 'localhost', port: 5433, user: 'ecms_app', password: 'ecms_dev_pw', database: `ecms_t_${DB_NAME}`, max: 3 });
const queries: string[] = [];
const db = drizzle({ client: pool, schema: tenantSchema, casing: 'snake_case', logger: { logQuery: (q: string) => queries.push(q) } }) as unknown as TenantDb;
const engine = new EngineService();
let ready = false;

const need = (t: TestContext) => { if (!ready) t.skip(); };
const run = <T>(fn: () => Promise<T>) => withTenant(db, fn);

/** Queries the engine sent while running `fn`. */
async function capture<T>(fn: () => Promise<T>): Promise<{ value: T; sent: string[] }> {
  queries.length = 0;
  const value = await run(fn);
  return { value, sent: [...queries] };
}
const count = (sent: string[], re: RegExp) => sent.filter((q) => re.test(q)).length;

async function failure(p: Promise<unknown>): Promise<{ status?: number; code?: string; details?: unknown }> {
  try {
    await p;
  } catch (e) {
    const ex = e as { getStatus?: () => number; getResponse?: () => { code?: string; details?: unknown } };
    return { status: ex.getStatus?.(), code: ex.getResponse?.()?.code, details: ex.getResponse?.()?.details };
  }
  throw new Error('expected a failure');
}

async function rooms(n: number, prefix: string, notes: string | null = null): Promise<number[]> {
  const r = await pool.query<{ id: number }>(
    `insert into rooms (name, notes) select $1 || '-' || g, $2 from generate_series(1, $3::int) g returning id`, [`${TAG}-${prefix}`, notes, n]);
  return r.rows.map((x) => x.id).sort((a, b) => a - b);
}

async function subjects(n: number, prefix: string): Promise<number[]> {
  const r = await pool.query<{ id: number }>(
    `insert into subjects (name_ar) select $1 || '-' || g from generate_series(1, $2::int) g returning id`, [`${TAG}-${prefix}`, n]);
  return r.rows.map((x) => x.id).sort((a, b) => a - b);
}

const calls: { hook: 'before' | 'after'; id: number; values: Values }[] = [];

beforeAll(async () => {
  MODELS['room']!.fields['notes']!.bulkEdit = true;
  MODELS['subject']!.fields['nameEn']!.bulkEdit = true;
  try {
    await pool.query('select 1 from rooms limit 1');
    ready = true;
  } catch {
    ready = false;
  }
  registerHooks('subject', {
    beforeUpdate(id, values) {
      calls.push({ hook: 'before', id, values: { ...values } });
      return values;
    },
    afterUpdate(row, changed) {
      calls.push({ hook: 'after', id: row.id, values: { ...changed } });
    },
  });
});

afterAll(async () => {
  await pool.end();
});

describe(`bulk update (ecms_t_${DB_NAME})`, () => {
  it('without update hooks: one set-based UPDATE and one audit batch, only for rows that change', async (t) => {
    need(t);
    const fresh = await rooms(50, 'a');
    const already = await rooms(10, 'b', 'done');
    const ids = [...fresh, ...already];
    const { value, sent } = await capture(() => engine.bulk('room', { action: 'update', ids, values: { notes: 'done' } }));
    expect(value).toEqual({ affected: 50 });
    expect(count(sent, /^update "rooms"/)).toBe(1);
    expect(count(sent, /^insert into "audit_log"/)).toBe(1);
    expect(sent.length).toBeLessThanOrEqual(6);

    const rows = await pool.query(`select count(*)::int as n from rooms where id = any($1::int[]) and notes = 'done'`, [ids]);
    expect(rows.rows[0].n).toBe(60);
    const audit = await pool.query(`select record_id, action, changes from audit_log where model = 'room' and record_id = any($1::int[]) order by record_id`, [ids]);
    expect(audit.rows).toHaveLength(50);
    expect(audit.rows[0]).toEqual({ record_id: fresh[0], action: 'update', changes: { notes: [null, 'done'] } });
  });

  it('archive without update hooks stays one statement', async (t) => {
    need(t);
    const ids = await rooms(30, 'c');
    const { value, sent } = await capture(() => engine.bulk('room', { action: 'archive', ids }));
    expect(value).toEqual({ affected: 30 });
    expect(count(sent, /^update "rooms"/)).toBe(1);
    expect(count(sent, /^insert into "audit_log"/)).toBe(1);
  });

  it(`caps bulk update at ${BULK_PER_RECORD_MAX} records (422 bulk_too_large) without writing anything`, async (t) => {
    need(t);
    const ids = await rooms(BULK_PER_RECORD_MAX + 1, 'd');
    const byIds = await failure(run(() => engine.bulk('room', { action: 'update', ids, values: { notes: 'too many' } })));
    expect(byIds).toMatchObject({ status: 422, code: 'bulk_too_large', details: { total: BULK_PER_RECORD_MAX + 1, max: BULK_PER_RECORD_MAX } });
    const byDomain = await failure(run(() => engine.bulk('room', { action: 'update', domain: ['name', 'ilike', `${TAG}-d-`], values: { notes: 'too many' } })));
    expect(byDomain).toMatchObject({ status: 422, code: 'bulk_too_large' });
    const touched = await pool.query(`select count(*)::int as n from rooms where id = any($1::int[]) and notes is not null`, [ids]);
    expect(touched.rows[0].n).toBe(0);
    // exactly at the cap is fine, and archiving a hook-less model is not capped
    expect(await run(() => engine.bulk('room', { action: 'update', ids: ids.slice(0, BULK_PER_RECORD_MAX), values: { notes: 'ok' } }))).toEqual({ affected: BULK_PER_RECORD_MAX });
    expect(await run(() => engine.bulk('room', { action: 'archive', ids }))).toEqual({ affected: BULK_PER_RECORD_MAX + 1 });
  });

  it('with update hooks: every record goes through beforeUpdate/afterUpdate; the audit is one batch', async (t) => {
    need(t);
    const ids = await subjects(3, 'e');
    calls.length = 0;
    const { value, sent } = await capture(() => engine.bulk('subject', { action: 'update', ids, values: { nameEn: 'Physics' } }));
    expect(value).toEqual({ affected: 3 });
    expect(calls.filter((c) => c.hook === 'before').map((c) => [c.id, c.values])).toEqual(ids.map((id) => [id, { nameEn: 'Physics' }]));
    expect(calls.filter((c) => c.hook === 'after').map((c) => c.id)).toEqual(ids);
    expect(count(sent, /^insert into "audit_log"/)).toBe(1);
  });

  it('with update hooks: archive/unarchive (bulk and DELETE) run the hooks with {active}', async (t) => {
    need(t);
    const ids = await subjects(2, 'f');
    calls.length = 0;
    expect(await run(() => engine.bulk('subject', { action: 'archive', ids }))).toEqual({ affected: 2 });
    expect(calls).toEqual(ids.flatMap((id) => [{ hook: 'before', id, values: { active: false } }, { hook: 'after', id, values: { active: false } }]));
    const audit = await pool.query(`select action, changes from audit_log where model = 'subject' and record_id = $1 order by id`, [ids[0]]);
    expect(audit.rows).toEqual([{ action: 'archive', changes: { active: [true, false] } }]);

    calls.length = 0;
    expect(await run(() => engine.bulk('subject', { action: 'unarchive', ids }))).toEqual({ affected: 2 });
    expect(calls.filter((c) => c.hook === 'before').map((c) => c.values)).toEqual([{ active: true }, { active: true }]);

    calls.length = 0;
    await run(() => engine.remove('subject', ids[0]!));
    expect(calls).toEqual([{ hook: 'before', id: ids[0], values: { active: false } }, { hook: 'after', id: ids[0], values: { active: false } }]);
    // already archived: nothing to do, no hook call
    calls.length = 0;
    expect(await run(() => engine.bulk('subject', { action: 'archive', ids: [ids[0]!] }))).toEqual({ affected: 0 });
    expect(calls).toEqual([]);
  });

  it(`with update hooks: archive is capped at ${BULK_PER_RECORD_MAX} records too`, async (t) => {
    need(t);
    const ids = await subjects(BULK_PER_RECORD_MAX + 1, 'g');
    expect(await failure(run(() => engine.bulk('subject', { action: 'archive', ids })))).toMatchObject({ status: 422, code: 'bulk_too_large' });
  });
});
