/**
 * Platform migration 0014_owner_password_reset («نسيت كلمة المرور؟» of a center owner; integration, local docker
 * Postgres on 5433, a throw-away platform database `ecms_platform_pr_m0014_…`): a database before 0014 holding codes of
 * every existing purpose; 0014 widens otp_challenges_purpose_chk with `password_reset`, nothing else. Run again — twice —
 * it changes nothing; a later `migrate` is a no-op; every row keeps its data (expand only) and the other checks and
 * indexes are untouched. Skipped when the database is not reachable.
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
import { migrateDb, migrationsFolder } from '../../src/db/migrator.js';

const ADMIN_DB = process.env.PLATFORM_DB ?? 'ecms_platform';
const DB = `ecms_platform_pr_m0014_${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const conn = { host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD };

const JOURNAL_ENTRIES = (JSON.parse(readFileSync(fileURLToPath(new URL('../../drizzle/platform/meta/_journal.json', import.meta.url)), 'utf8')) as { entries: unknown[] }).entries.length;
const MIGRATION = readFileSync(fileURLToPath(new URL('../../drizzle/platform/0014_owner_password_reset.sql', import.meta.url)), 'utf8')
  .split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean);

async function client(database: string, c = conn): Promise<pg.Client> {
  const cl = new pg.Client({ ...c, database, connectionTimeoutMillis: 2000 });
  cl.on('error', () => undefined);
  await cl.connect();
  return cl;
}

const up = await client(ADMIN_DB).then(async (c) => {
  await c.query(`CREATE DATABASE ${c.escapeIdentifier(DB)}`);
  await c.end();
  return true;
}, () => false);

/** A migrations folder holding every migration before 0014 (production's platform state). */
function stageBefore0014(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ecms-m0014-'));
  const src = migrationsFolder('platform');
  cpSync(join(src, 'meta'), join(dir, 'meta'), { recursive: true });
  const journal = JSON.parse(readFileSync(join(src, 'meta/_journal.json'), 'utf8')) as { entries: { tag: string }[] };
  journal.entries = journal.entries.filter((e) => e.tag < '0014');
  for (const e of journal.entries) cpSync(join(src, `${e.tag}.sql`), join(dir, `${e.tag}.sql`));
  writeFileSync(join(dir, 'meta/_journal.json'), JSON.stringify(journal));
  return dir;
}

type Row = Record<string, unknown>;

describe.skipIf(!up)('platform migration 0014_owner_password_reset (integration)', () => {
  let db: pg.Client;
  const q = async <T extends Row = Row>(text: string, params: unknown[] = []): Promise<T[]> => (await db.query(text, params)).rows as T[];
  const rerun = async () => {
    for (const s of MIGRATION) await db.query(s);
  };
  const purposeCheck = async () =>
    (await q<{ def: string }>(`select pg_get_constraintdef(oid) as def from pg_constraint where conname = 'otp_challenges_purpose_chk'`))[0]?.def ?? '';
  // the objects of LATER migrations are left out: `migrateDb` applies them too — 0015_learning (Phase 9): its tables;
  // 0016_mobile_apps (Phase 8, p8-0): app_directory, otp_challenges.device_hash and its index, the widened platform_secrets_key_chk;
  // 0017_learning_workers (Phase 9b, p9b-0): learning_workers (and learning_jobs' columns: that table is left out already);
  // 0018_plans_addons (Phase 10, p10-0): its four tables, plans.entitlements, the subscriptions' grace / pending columns
  // and their constraints, the widened kind / cancel-reason checks and the redefined billing_orders_live_period_uq;
  // 0019_tenant_activity (sales): tenant_activity; 0020_tenant_wipes: tenant_wipes (and otp_challenges_purpose_chk + center_reset:
  // the check is compared on its `password_reset`, below); 0021_leads_one_per_phone: leads, lead_activities, leads_merged
  const LATER = `'learning_jobs', 'learning_usage_daily', 'app_directory', 'learning_workers', 'addons', 'addon_prices', 'subscription_addons', 'billing_lines',
    'tenant_activity', 'tenant_wipes', 'leads', 'lead_activities', 'leads_merged'`;
  const LATER_CONS = `'platform_secrets_key_chk', 'plans_entitlements_chk', 'plans_entitlements_not_null', 'subscriptions_pending_chk', 'subscriptions_pending_plan_id_plans_id_fk',
    'billing_invoices_kind_chk', 'billing_orders_kind_chk', 'billing_orders_cancel_reason_chk'`;
  const LATER_COLS = `('plans', 'entitlements'), ('subscriptions', 'learning_grace_until'), ('subscriptions', 'pending_plan_id'), ('subscriptions', 'pending_from'), ('otp_challenges', 'device_hash')`;
  const shape = async () => ({
    cons: await q(`select conrelid::regclass::text as t, conname, pg_get_constraintdef(oid) as def from pg_constraint
      where connamespace = 'public'::regnamespace and conrelid::regclass::text not in (${LATER}) and conname not in (${LATER_CONS}) order by 1, 2`),
    idx: await q(`select tablename, indexname, indexdef from pg_indexes where schemaname = 'public' and tablename not in (${LATER})
      and indexname not in ('otp_challenges_device_idx', 'billing_orders_live_period_uq') order by 1, 2`),
    cols: await q(`select table_name, column_name, data_type, is_nullable, column_default from information_schema.columns
      where table_schema = 'public' and table_name not in (${LATER}) and (table_name, column_name) not in (${LATER_COLS}) order by 1, 2`),
  });
  const challenge = (purpose: string, tenantId: number | null) =>
    q(`insert into otp_challenges (purpose, tenant_id, phone_hash, code_hmac, expires_at, send_count) values ($1, $2, 'ph', 'hm', now() + interval '5 minutes', 1)`, [purpose, tenantId]);

  beforeAll(async () => {
    db = await client(DB);
    const staged = stageBefore0014();
    try {
      await migrate(drizzle({ client: db }), { migrationsFolder: staged });
    } finally {
      rmSync(staged, { recursive: true, force: true });
    }
    await challenge('signup', null);
    await challenge('find_center', null);
    await challenge('portal_login', 1);
  });

  afterAll(async () => {
    await db?.end().catch(() => undefined);
    const admin = await client(ADMIN_DB);
    try {
      for (let attempt = 1; ; attempt++) {
        try {
          await admin.query(`DROP DATABASE IF EXISTS ${admin.escapeIdentifier(DB)} WITH (FORCE)`);
          break;
        } catch (e) {
          if ((e as { code?: string }).code !== '42501' || attempt >= 10) throw e;
          await new Promise((r) => setTimeout(r, 300 * attempt));
        }
      }
    } finally {
      await admin.end();
    }
  }, 60_000);

  it('before 0014 the new purpose is refused', async () => {
    expect(await purposeCheck()).not.toContain('password_reset');
    await expect(challenge('password_reset', 1)).rejects.toMatchObject({ constraint: 'otp_challenges_purpose_chk' });
  });

  it('widens the purpose check only; two reruns and a later migrate change nothing', async () => {
    const before = await shape();
    await migrateDb(DB, 'platform');
    expect(await purposeCheck()).toContain('password_reset');
    const first = await shape();
    const changed = first.cons.filter((c, i) => JSON.stringify(c) !== JSON.stringify(before.cons[i]));
    expect(changed.map((c) => c['conname'])).toEqual(['otp_challenges_purpose_chk']);
    expect(first.cons.length).toBe(before.cons.length);
    expect(first.idx).toEqual(before.idx);
    expect(first.cols).toEqual(before.cols);
    await rerun();
    await rerun();
    expect(await shape()).toEqual(first);
    await migrateDb(DB, 'platform');
    expect((await q(`select count(*)::int as n from drizzle.__drizzle_migrations`))[0]).toEqual({ n: JOURNAL_ENTRIES });
  });

  it('expand only: every row keeps its data; the new purpose is accepted, an unknown one still refused', async () => {
    expect(await q(`select purpose, tenant_id, code_hmac, send_count from otp_challenges order by purpose`)).toEqual([
      { purpose: 'find_center', tenant_id: null, code_hmac: 'hm', send_count: 1 },
      { purpose: 'portal_login', tenant_id: 1, code_hmac: 'hm', send_count: 1 },
      { purpose: 'signup', tenant_id: null, code_hmac: 'hm', send_count: 1 },
    ]);
    await challenge('password_reset', 1);
    expect(await q(`select purpose from otp_challenges where purpose = 'password_reset'`)).toEqual([{ purpose: 'password_reset' }]);
    await expect(challenge('owner_reset', 1)).rejects.toMatchObject({ constraint: 'otp_challenges_purpose_chk' });
  });
});
