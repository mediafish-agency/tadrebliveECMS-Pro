/**
 * Tenant migration 0016_wa_indexes (integration, local docker Postgres on 5433, a throw-away database): a center at 0015
 * — production's state since wa-0 shipped — holding WhatsApp rows (a conversation, a media file, messages with and
 * without it, outbox rows with and without a conversation); 0016 adds wa_messages_media_idx and
 * wa_outbox_conversation_idx (both partial: NOT NULL only) and reminder_log.wa_status (Q5-R4: nullable, no default),
 * keeps every row; run again — twice — it changes nothing; a
 * later `migrate` is a no-op; the cascades they serve (a media row deleted → its messages SET NULL, a conversation
 * deleted → its outbox rows gone) still hold. Skipped when the database is not reachable.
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
const TENANT_DB = `ecms_t_m0016_${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const conn = { host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD };
const INDEXES = ['wa_messages_media_idx', 'wa_outbox_conversation_idx'];

const journal = () => JSON.parse(readFileSync(join(migrationsFolder('tenant'), 'meta/_journal.json'), 'utf8')) as { entries: { tag: string }[] };
const MIGRATION = readFileSync(fileURLToPath(new URL('../../drizzle/tenant/0016_wa_indexes.sql', import.meta.url)), 'utf8')
  .split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean);

async function client(database: string): Promise<pg.Client> {
  const cl = new pg.Client({ ...conn, database, connectionTimeoutMillis: 2000 });
  cl.on('error', () => undefined);
  await cl.connect();
  return cl;
}

const up = await client(ADMIN_DB).then(async (c) => {
  await c.query(`CREATE DATABASE ${c.escapeIdentifier(TENANT_DB)} TEMPLATE template0 ENCODING 'UTF8' LOCALE_PROVIDER builtin BUILTIN_LOCALE 'C.UTF-8'`);
  await c.end();
  return true;
}, () => false);

/** The migrations before 0016 only (production since wa-0), applied with drizzle's migrator as production did. */
async function migrateTo0015(db: pg.Client): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'ecms-m0016-'));
  try {
    const src = migrationsFolder('tenant');
    cpSync(join(src, 'meta'), join(dir, 'meta'), { recursive: true });
    const j = journal();
    j.entries = j.entries.filter((e) => e.tag < '0016');
    for (const e of j.entries) cpSync(join(src, `${e.tag}.sql`), join(dir, `${e.tag}.sql`));
    writeFileSync(join(dir, 'meta/_journal.json'), JSON.stringify(j));
    await migrate(drizzle({ client: db }), { migrationsFolder: dir });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

type Row = Record<string, unknown>;

describe.skipIf(!up)('tenant migration 0016_wa_indexes (integration)', () => {
  let db: pg.Client;
  const q = async <T extends Row = Row>(text: string, params: unknown[] = []): Promise<T[]> => (await db.query(text, params)).rows as T[];
  const indexes = () => q(`select tablename, indexname, indexdef from pg_indexes where indexname = any($1) order by indexname`, [INDEXES]);
  const counts = async () => (await q(`select (select count(*)::int from wa_conversations) as c, (select count(*)::int from wa_media) as m,
    (select count(*)::int from wa_messages) as msg, (select count(*)::int from wa_outbox) as o`))[0];
  let conv = 0;
  let media = 0;

  beforeAll(async () => {
    db = await client(TENANT_DB);
    await migrateTo0015(db);
    conv = (await q<{ id: number }>(`insert into wa_conversations (phone_e164) values ('+201012345678') returning id`))[0]!.id;
    media = (await q<{ id: number }>(`insert into wa_media (conversation_id, direction, mime, status) values ($1, 'in', 'image/jpeg', 'stored') returning id`, [conv]))[0]!.id;
    await q(`insert into wa_messages (conversation_id, direction, kind, status, source, media_id) values ($1, 'in', 'image', 'received', 'inbound', $2), ($1, 'out', 'text', 'pending', 'chat', null)`, [conv, media]);
    await q(`insert into wa_outbox (idem_key, kind, source, phone_e164, conversation_id, payload) values ('chat:a', 'text', 'chat', '+201012345678', $1, '{}'), ('read:b', 'read', 'system', '+201012345678', null, '{}')`, [conv]);
  });

  afterAll(async () => {
    await db?.end().catch(() => undefined);
    const admin = await client(ADMIN_DB);
    await admin.query(`DROP DATABASE IF EXISTS ${admin.escapeIdentifier(TENANT_DB)} WITH (FORCE)`).finally(() => admin.end());
  }, 120_000);

  it('from production\'s 0015: adds both partial indexes and keeps every row; reruns and a later migrate change nothing', async () => {
    expect(await indexes()).toEqual([]);
    const rows = await counts();
    await migrateDb(TENANT_DB, 'tenant');
    const first = await indexes();
    expect(first).toEqual([
      { tablename: 'wa_messages', indexname: 'wa_messages_media_idx', indexdef: 'CREATE INDEX wa_messages_media_idx ON public.wa_messages USING btree (media_id) WHERE (media_id IS NOT NULL)' },
      { tablename: 'wa_outbox', indexname: 'wa_outbox_conversation_idx', indexdef: 'CREATE INDEX wa_outbox_conversation_idx ON public.wa_outbox USING btree (conversation_id) WHERE (conversation_id IS NOT NULL)' },
    ]);
    expect(await counts()).toEqual(rows);
    // Q5-R4: reminder_log.wa_status, nullable text without a default (catalog only), null on every existing row
    const col = () => q(`select data_type, is_nullable, column_default from information_schema.columns where table_name = 'reminder_log' and column_name = 'wa_status'`);
    expect(await col()).toEqual([{ data_type: 'text', is_nullable: 'YES', column_default: null }]);
    for (let i = 0; i < 2; i++) for (const s of MIGRATION) await q(s);
    expect(await indexes()).toEqual(first);
    expect(await col()).toEqual([{ data_type: 'text', is_nullable: 'YES', column_default: null }]);
    await migrateDb(TENANT_DB, 'tenant'); // already applied: a no-op
    expect((await q(`select count(*)::int as n from drizzle.__drizzle_migrations`))[0]).toEqual({ n: journal().entries.length });
    expect(await indexes()).toEqual(first);
  });

  it('the deletes they serve: a media row → its messages SET NULL; a conversation → its outbox rows and messages gone', async () => {
    await q(`delete from wa_media where id = $1`, [media]);
    expect(await q(`select media_id from wa_messages order by id`)).toEqual([{ media_id: null }, { media_id: null }]);
    await q(`delete from wa_conversations where id = $1`, [conv]);
    expect(await q(`select idem_key from wa_outbox order by id`)).toEqual([{ idem_key: 'read:b' }]);
    expect(await counts()).toEqual({ c: 0, m: 0, msg: 0, o: 1 });
  });
});
