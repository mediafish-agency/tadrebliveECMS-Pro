/**
 * Platform migration 0021_leads_one_per_phone (integration, local docker Postgres on 5433, a throw-away platform database): a
 * database before 0021 with duplicate leads and signups in the shapes production holds. Skipped when the database is not reachable.
 */
import '../core/test-env.js';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrationsFolder } from '../../src/db/migrator.js';

const ADMIN_DB = process.env.PLATFORM_DB ?? 'ecms_platform';
const DB = `ecms_platform_m0021_${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const conn = { host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD };

const MIGRATION = readFileSync(fileURLToPath(new URL('../../drizzle/platform/0021_leads_one_per_phone.sql', import.meta.url)), 'utf8')
  .split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean);

async function client(database: string): Promise<pg.Client> {
  const cl = new pg.Client({ ...conn, database, connectionTimeoutMillis: 2000 });
  cl.on('error', () => undefined);
  await cl.connect();
  return cl;
}

const up = await client(ADMIN_DB).then(async (c) => {
  await c.query(`CREATE DATABASE ${c.escapeIdentifier(DB)}`);
  await c.end();
  return true;
}, () => false);

/** A migrations folder holding everything before 0021 (production before this migration). */
function stageBefore(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ecms-m0021-'));
  const src = migrationsFolder('platform');
  cpSync(join(src, 'meta'), join(dir, 'meta'), { recursive: true });
  const journal = JSON.parse(readFileSync(join(src, 'meta/_journal.json'), 'utf8')) as { entries: { tag: string }[] };
  journal.entries = journal.entries.filter((e) => e.tag < '0021');
  for (const e of journal.entries) cpSync(join(src, `${e.tag}.sql`), join(dir, `${e.tag}.sql`));
  writeFileSync(join(dir, 'meta/_journal.json'), JSON.stringify(journal));
  return dir;
}

describe.skipIf(!up)('platform migration 0021_leads_one_per_phone (integration)', () => {
  let db: pg.Client;
  const lead = async (phone: string, kind: string, status: string, at: string, extra: { name?: string; message?: string | null; email?: string | null } = {}) =>
    (await db.query<{ id: number; number: string }>(
      `insert into leads (kind, status, name, phone_e164, message, email, created_at, closed_at) values ($1, $2, $3, $4, $5, $6, $7, case when $2 in ('won','lost','spam') then $7::timestamptz end) returning id, number`,
      [kind, status, extra.name ?? 'اسم', phone, extra.message ?? null, extra.email ?? null, at],
    )).rows[0]!;
  const signup = async (phone: string, status: string, at: string, extra: { owner?: string | null; leadId?: number | null } = {}) =>
    (await db.query<{ id: number }>(`insert into signups (status, phone_e164, owner_name, lead_id, created_at, consents) values ($1, $2, $3, $4, $5, '{"privacy":true,"marketing":false}') returning id`,
      [status, phone, extra.owner ?? null, extra.leadId ?? null, at])).rows[0]!.id;
  const leadsOf = async (phone: string) => (await db.query(`select * from leads where phone_e164 = $1`, [phone])).rows;
  const snapshot = async () => ({
    leads: (await db.query('select id, number, status, kind, last_inbound_at from leads order by id')).rows,
    activities: (await db.query('select id, lead_id, kind, body from lead_activities order by id')).rows,
    merged: (await db.query('select count(*)::int as n from leads_merged')).rows[0].n,
  });
  let oldest: { id: number; number: string };
  let middle: { id: number; number: string };
  let newest: { id: number; number: string };
  let abandonedSignup: number;

  beforeAll(async () => {
    db = await client(DB);
    const staged = stageBefore();
    try {
      await migrate(drizzle({ client: db }), { migrationsFolder: staged });
    } finally {
      rmSync(staged, { recursive: true, force: true });
    }
    // three leads for one phone, with a signup and a follow-up on the older ones
    oldest = await lead('+201066600001', 'contact', 'contacted', '2026-10-01T10:00:00Z', { name: 'الاسم القديم', message: 'أول رسالة', email: 'a@example.com' });
    middle = await lead('+201066600001', 'demo', 'spam', '2026-10-05T10:00:00Z', { name: 'اسم أوسط', message: 'ثاني رسالة' });
    newest = await lead('+201066600001', 'signup_abandoned', 'new', '2026-10-09T10:00:00Z', { name: '—' });
    await db.query(`insert into lead_activities (lead_id, kind, body) values ($1, 'call', 'مكالمة قديمة')`, [middle.id]);
    abandonedSignup = await signup('+201066600001', 'expired', '2026-10-08T10:00:00Z', { owner: 'مالك', leadId: newest.id });
    // a closed lead and a later signup: the merge does not reopen it
    await lead('+201066600002', 'contact', 'lost', '2026-10-02T10:00:00Z');
    await signup('+201066600002', 'expired', '2026-10-06T10:00:00Z');
    // only signups: the newest signup speaks for the phone
    await signup('+201066600003', 'expired', '2026-10-03T10:00:00Z', { owner: 'الأقدم' });
    await signup('+201066600003', 'done', '2026-10-07T10:00:00Z', { owner: 'الأحدث' });
    // one lead, no signup
    await lead('+201066600004', 'demo', 'contacted', '2026-10-04T10:00:00Z', { message: 'وحدها' });
    for (const s of MIGRATION) await db.query(s);
  }, 60_000);

  afterAll(async () => {
    await db?.end();
    const c = await client(ADMIN_DB);
    await c.query(`DROP DATABASE IF EXISTS ${c.escapeIdentifier(DB)} WITH (FORCE)`);
    await c.end();
  });

  it('one lead per phone: the oldest number stays, the newest status and kind win, the latest details and the name fill in', async () => {
    const rows = await leadsOf('+201066600001');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: oldest.id, number: oldest.number, status: 'new', kind: 'signup_abandoned', closed_at: null, name: 'اسم أوسط', message: 'ثاني رسالة', email: 'a@example.com',
      signup_id: abandonedSignup, signup_stage: 'expired',
    });
    expect(rows[0].created_at.toISOString()).toBe('2026-10-01T10:00:00.000Z');
  });

  it('nothing is lost: every message and activity moves to the survivor, the signup follows, a copy of each merged row is kept', async () => {
    const log = (await db.query(`select kind, body from lead_activities where lead_id = $1 order by at, id`, [oldest.id])).rows;
    expect(log.filter((a) => a.kind === 'inbound').map((a) => a.body)).toEqual(['أول رسالة', 'ثاني رسالة', null, null]);
    expect(log.find((a) => a.kind === 'call')?.body).toBe('مكالمة قديمة');
    expect(log.find((a) => a.kind === 'note')?.body).toBe(`دُمج في هذا السجل: ${middle.number}، ${newest.number}`);
    expect((await db.query(`select lead_id from signups where id = $1`, [abandonedSignup])).rows[0].lead_id).toBe(oldest.id);
    const merged = (await db.query(`select merged_into, row->>'number' as number from leads_merged order by id`)).rows;
    expect(merged).toEqual([{ merged_into: oldest.id, number: middle.number }, { merged_into: oldest.id, number: newest.number }]);
  });

  it('a closed lead stays closed; its later signup links and shows', async () => {
    expect(await leadsOf('+201066600002')).toMatchObject([{ status: 'lost', signup_stage: 'expired' }]);
    expect((await leadsOf('+201066600002'))[0].closed_at).toBeInstanceOf(Date);
  });

  it('a phone with only signups gets one new lead from the newest signup, dated from the first', async () => {
    const rows = await leadsOf('+201066600003');
    expect(rows).toMatchObject([{ kind: 'signup', status: 'new', name: 'الأحدث', signup_stage: 'done' }]);
    expect(rows[0].created_at.toISOString()).toBe('2026-10-03T10:00:00.000Z');
    expect(rows[0].last_inbound_at.toISOString()).toBe('2026-10-07T10:00:00.000Z');
    const linked = (await db.query(`select lead_id from signups where phone_e164 = '+201066600003'`)).rows;
    expect(linked.map((r) => r.lead_id)).toEqual([rows[0].id, rows[0].id]);
  });

  it('an untouched lead keeps its status and details', async () => {
    expect(await leadsOf('+201066600004')).toMatchObject([{ status: 'contacted', message: 'وحدها', signup_stage: null }]);
  });

  it('running it again changes nothing', async () => {
    const before = await snapshot();
    for (const s of MIGRATION) await db.query(s);
    expect(await snapshot()).toEqual(before);
  });

  it('the database refuses a second lead for a phone; leads without a phone are not limited', async () => {
    await expect(lead('+201066600004', 'demo', 'new', '2026-10-10T10:00:00Z')).rejects.toThrow(/leads_phone_uq/);
    for (let i = 0; i < 2; i++) await db.query(`insert into leads (kind, name) values ('contact', 'بلا رقم')`);
  });

  it('the trigger: a signup moves its lead on, and an older signup never overwrites a newer one', async () => {
    const [row] = await leadsOf('+201066600003');
    const both = (await db.query(`select id from signups where phone_e164 = '+201066600003' order by id`)).rows;
    await db.query(`update signups set status = 'failed', center_name_ar = 'مركز قديم' where id = $1`, [both[0].id]);
    expect(await leadsOf('+201066600003')).toMatchObject([{ id: row.id, signup_stage: 'done' }]);
    await db.query(`update signups set center_name_ar = 'مركز جديد' where id = $1`, [both[1].id]);
    expect(await leadsOf('+201066600003')).toMatchObject([{ center_name: 'مركز جديد' }]);
  });
});
