/**
 * WhatsApp retention (P, apps/api/src/whatsapp/retention.ts; docs/WHATSAPP.md §6, docs/PRIVACY.md R25–R28) on a real
 * local Postgres (docker :5433): ONE throw-away center database `p5p_wa_ret_<run>`, migrated with the real tenant
 * migrations (0015_whatsapp included), dropped at the end; the private store is a LocalStore in a temporary directory,
 * and — once S1's SpacesStore is in the tree — the fake Spaces (test/fakes/fake-s3.ts) too.
 * Every rule at its boundary (a row just past it goes, one just inside stays): OTP sends (7 days), webhook events (7 days
 * after processing; 7 days after receipt when never processed), terminal outbox rows (30 days after their last update;
 * live rows never), the login token of a terminal row masked after 24 hours (updated_at unchanged), conversations (12
 * months after the last message) with their messages, media rows, outbox rows and STORAGE OBJECTS — objects removed and
 * checked gone before any row; an object that cannot be removed keeps its conversation; another center's key is never
 * deleted; a live send keeps its conversation; reminder_log survives (wa_message_id null); opt-outs, settings and
 * templates untouched. Then idempotency, the bounds (batch size, batches per run, the time budget, object batches) and a
 * batch meeting a lock giving up without stopping the other rules. Skipped when the database is not reachable.
 */
import '../core/test-env.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { migrateDb } from '../../src/db/migrator.js';
import * as tenantSchema from '../../src/db/tenant.schema.js';
import type { TenantDb } from '../../src/db/types.js';
import { LocalStore, privateMedia, publicMedia, setLocalMediaRootsForTests, setMediaStorageForTests, type ObjectStore } from '../../src/core/storage/object-store.js';
import { WA_RETENTION, WaRetentionError, purgeWhatsappData, type WaPurgeCounts, type WaPurgeOptions } from '../../src/whatsapp/retention.js';
import { FAKE_S3_DEFAULT_ENV, startFakeS3 } from '../fakes/fake-s3.js';

// the bucket the API would use with MEDIA_STORAGE=spaces (env() is read once: set before anything reads it)
const s3 = await startFakeS3();
Object.assign(process.env, {
  MEDIA_S3_ENDPOINT: s3.endpoint, MEDIA_S3_REGION: FAKE_S3_DEFAULT_ENV.region, MEDIA_S3_BUCKET: FAKE_S3_DEFAULT_ENV.bucket,
  MEDIA_S3_KEY: FAKE_S3_DEFAULT_ENV.key, MEDIA_S3_SECRET: FAKE_S3_DEFAULT_ENV.secret, MEDIA_CDN_BASE: s3.cdnBase,
});

const ADMIN_DB = process.env.PLATFORM_DB ?? 'ecms_platform';
const DB = `p5p_wa_ret_${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const conn = { host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD };
const MEDIA_DIR = mkdtempSync(join(tmpdir(), 'p5p-wa-media-'));
setLocalMediaRootsForTests({ private: MEDIA_DIR });

async function admin<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ ...conn, database: ADMIN_DB, connectionTimeoutMillis: 2000 });
  c.on('error', () => undefined);
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end().catch(() => undefined);
  }
}

const up = await admin(async (c) => {
  await c.query(`CREATE DATABASE ${c.escapeIdentifier(DB)} TEMPLATE template0 ENCODING 'UTF8' LOCALE_PROVIDER builtin BUILTIN_LOCALE 'C.UTF-8'`);
  return true;
}).catch(() => false);

/** S1's SpacesStore is in the tree (wa-0's stub throws): the Spaces variant runs. */
const spacesBuilt = (() => {
  try {
    setMediaStorageForTests('spaces');
    privateMedia();
    return true;
  } catch {
    return false;
  } finally {
    setMediaStorageForTests(null);
  }
})();

const TENANT = 7;
const PREFIX = `t${TENANT}/wa/`;
const SEC = 1000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
const NOW = new Date('2026-10-15T10:00:00.000Z');
const ago = (ms: number): Date => new Date(NOW.getTime() - ms);
const monthsAgo = (months: number, plusMs = 0): Date => {
  const d = new Date(NOW.getTime());
  d.setUTCMonth(d.getUTCMonth() - months);
  return new Date(d.getTime() + plusMs);
};
const iso = (d: Date | null | undefined): string | null => (d ? d.toISOString() : null);
const ZERO: WaPurgeCounts = { conversations: 0, objects: 0, objectsLeft: 0, outbox: 0, scrubbed: 0, webhookEvents: 0, otpSends: 0, done: true };
const TOKEN = 'A'.repeat(20) + '-_' + 'z9'.repeat(10) + 'Q'; // 43 base64url characters

let phoneSeq = 0;
const nextPhone = (): string => `+20101${String(3_000_000 + ++phoneSeq).padStart(7, '0')}`;
let keySeq = 0;
const nextKey = (prefix = PREFIX): string => `${prefix}in/2025/09/${String(++keySeq).padStart(32, '0')}.jpg`;

describe.skipIf(!up)('whatsapp retention (integration)', () => {
  let pool: pg.Pool;
  let db: TenantDb;
  let store: ObjectStore = privateMedia();
  const q = async <T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> => (await pool.query(text, params)).rows as T[];
  const count = async (table: string, where = 'true'): Promise<number> => Number((await q<{ n: string }>(`select count(*) as n from ${table} where ${where}`))[0]!.n);
  const ids = async (table: string, where = 'true'): Promise<number[]> => (await q<{ id: string }>(`select id from ${table} where ${where} order by id`)).map((r) => Number(r.id));
  const exists = async (key: string): Promise<boolean> => (await store.head(key)) !== null;

  /* ------------------------------------------------------------------ seeding */

  async function conversation(lastMessageAt: Date, phone = nextPhone()): Promise<number> {
    const [r] = await q<{ id: number }>(
      `insert into wa_conversations (phone_e164, profile_name, last_message_at, last_inbound_at, last_preview, created_at)
       values ($1, 'ولي أمر', $2, $2, 'نص', $2) returning id`, [phone, iso(lastMessageAt)]);
    return r!.id;
  }
  async function media(conversationId: number, o: { key?: string | null; status?: string; put?: boolean } = {}): Promise<{ id: number; key: string | null }> {
    const key = o.key === undefined ? nextKey() : o.key;
    if (key && o.put !== false) await store.put(key, Buffer.from(`bytes of ${key}`), { contentType: 'image/jpeg' });
    const [r] = await q<{ id: number }>(
      `insert into wa_media (conversation_id, direction, meta_media_id, storage_key, mime, bytes, status)
       values ($1, 'in', '123456', $2, 'image/jpeg', 10, $3) returning id`, [conversationId, key, o.status ?? (key ? 'stored' : 'pending')]);
    return { id: r!.id, key };
  }
  async function message(conversationId: number, o: { mediaId?: number | null; at?: Date } = {}): Promise<number> {
    const [r] = await q<{ id: number }>(
      `insert into wa_messages (conversation_id, wamid, direction, kind, body, media_id, status, status_rank, source, created_at)
       values ($1, $2, 'in', $3, 'مرحبًا', $4, 'received', 0, 'inbound', $5) returning id`,
      [conversationId, `wamid.${phoneSeq}.${Math.random()}`, o.mediaId ? 'image' : 'text', o.mediaId ?? null, iso(o.at ?? NOW)]);
    return r!.id;
  }
  async function outbox(o: { status: string; updatedAt?: Date; createdAt?: Date; conversationId?: number | null; payload?: unknown; alt?: unknown; source?: string }): Promise<number> {
    const created = o.createdAt ?? o.updatedAt ?? NOW;
    const [r] = await q<{ id: number }>(
      `insert into wa_outbox (idem_key, kind, source, phone_e164, conversation_id, payload, alt_payload, status, created_at, updated_at)
       values ($1, 'text', $2, $3, $4, $5, $6, $7, $8, $9) returning id`,
      [`k:${Math.random()}`, o.source ?? 'reminder', nextPhone(), o.conversationId ?? null, JSON.stringify(o.payload ?? { type: 'text', text: { body: 'نص' } }),
        o.alt === undefined ? null : JSON.stringify(o.alt), o.status, iso(created), iso(o.updatedAt ?? created)]);
    return r!.id;
  }
  async function event(o: { receivedAt: Date; processedAt?: Date | null }): Promise<number> {
    const [r] = await q<{ id: number }>(
      `insert into wa_webhook_events (body_sha256, payload, received_at, processed_at, attempts) values ($1, '{"object":"whatsapp_business_account"}', $2, $3, $4) returning id`,
      [`${Math.random()}`.padEnd(64, '0'), iso(o.receivedAt), iso(o.processedAt), o.processedAt ? 1 : 5]);
    return r!.id;
  }
  async function otpSend(createdAt: Date): Promise<number> {
    const [r] = await q<{ id: number }>(`insert into wa_otp_sends (idem_key, language, status, created_at) values ($1, 'ar', 'accepted', $2) returning id`,
      [`otp:${Math.random()}:1`, iso(createdAt)]);
    return r!.id;
  }
  let studentSeq = 0;
  async function reminderOf(messageId: number): Promise<number> {
    const [s] = await q<{ id: number }>(`insert into students (code, name_ar) values ($1, 'طالب') returning id`, [`P5P-${++studentSeq}`]);
    const [r] = await q<{ id: number }>(`insert into reminder_log (kind, student_id, phone, message, channel, wa_message_id) values ('absence', $1, '01012345678', 'رسالة', 'wa_api', $2) returning id`, [s!.id, messageId]);
    return r!.id;
  }
  const loginLink = (token = TOKEN) => `https://p5p-center.ecms.tadreb.live/portal/login#t=${token}`;

  const purge = (now: Date = NOW, opts: WaPurgeOptions = {}) => purgeWhatsappData(db, TENANT, now, { store, ...opts });
  const failure = async (p: Promise<unknown>): Promise<WaRetentionError> => {
    const e = await p.then(() => null, (x: unknown) => x);
    expect(e).toBeInstanceOf(WaRetentionError);
    return e as WaRetentionError;
  };

  beforeAll(async () => {
    await migrateDb(DB, 'tenant');
    pool = new pg.Pool({ ...conn, database: DB, max: 4 });
    pool.on('error', () => undefined);
    db = drizzle({ client: pool, schema: tenantSchema, casing: 'snake_case' });
  });

  afterAll(async () => {
    await pool?.end().catch(() => undefined);
    await admin((c) => c.query(`DROP DATABASE IF EXISTS ${c.escapeIdentifier(DB)} WITH (FORCE)`)).catch(() => undefined);
    setLocalMediaRootsForTests({ private: null });
    setMediaStorageForTests(null);
    rmSync(MEDIA_DIR, { recursive: true, force: true });
    await s3.close();
  }, 120_000);

  beforeEach(async () => {
    store = privateMedia();
    await q(`truncate wa_outbox, wa_messages, wa_media, wa_conversations, wa_webhook_events, wa_otp_sends, wa_optouts, wa_templates, reminder_log, students restart identity cascade`);
  });

  /* ------------------------------------------------------------------ the rules at their boundaries */

  it('R28 OTP sends: 7 days', async () => {
    await otpSend(ago(7 * DAY + SEC));
    const young = await otpSend(ago(7 * DAY - SEC));
    expect(await purge()).toEqual({ ...ZERO, otpSends: 1 });
    expect(await ids('wa_otp_sends')).toEqual([young]);
  });

  it('R26 webhook events: 7 days after processing (not after receipt); 7 days after receipt when never processed', async () => {
    await event({ receivedAt: ago(9 * DAY), processedAt: ago(7 * DAY + SEC) });
    const processedYoung = await event({ receivedAt: ago(9 * DAY), processedAt: ago(7 * DAY - SEC) }); // received long ago, processed late
    await event({ receivedAt: ago(7 * DAY + SEC), processedAt: null });
    const pendingYoung = await event({ receivedAt: ago(7 * DAY - SEC), processedAt: null });
    expect(await purge()).toEqual({ ...ZERO, webhookEvents: 2 });
    expect(await ids('wa_webhook_events')).toEqual([processedYoung, pendingYoung]);
  });

  it('R27 outbox: terminal rows 30 days after their last update; live rows never', async () => {
    const goneIds: number[] = [];
    const keptIds: number[] = [];
    for (const status of ['sent', 'failed', 'failed_unknown', 'cancelled', 'expired']) {
      goneIds.push(await outbox({ status, createdAt: ago(40 * DAY), updatedAt: ago(30 * DAY + SEC) }));
      keptIds.push(await outbox({ status, createdAt: ago(40 * DAY), updatedAt: ago(30 * DAY - SEC) }));
    }
    for (const status of ['queued', 'sending', 'in_doubt']) keptIds.push(await outbox({ status, createdAt: ago(90 * DAY), updatedAt: ago(90 * DAY) }));
    expect(await purge()).toEqual({ ...ZERO, outbox: 5 });
    expect(await ids('wa_outbox')).toEqual(keptIds.sort((a, b) => a - b));
  });

  it('R27 login tokens: masked in a terminal row once it is 24 hours old, payload and alt_payload, valid JSON, updated_at unchanged', async () => {
    const text = { type: 'text', text: { body: `ادخل إلى البوابة: ${loginLink()} مع تحيات المركز` } };
    const tpl = {
      type: 'template', template: { name: 'ecms_portal_link_v1', language: { code: 'ar' }, components: [{ type: 'body', parameters: [{ type: 'text', parameter_name: 'link', text: loginLink() }] }] },
      _ecms: { body: `ادخل إلى البوابة: ${loginLink('…')}` },
    };
    const updatedAt = ago(2 * DAY);
    const old = await outbox({ status: 'sent', source: 'portal_link', createdAt: ago(24 * HOUR + SEC), updatedAt, payload: text, alt: tpl });
    const failed = await outbox({ status: 'failed_unknown', source: 'portal_link', createdAt: ago(3 * DAY), updatedAt, payload: tpl });
    const young = await outbox({ status: 'sent', source: 'portal_link', createdAt: ago(24 * HOUR - SEC), payload: text, alt: tpl });
    const live = await outbox({ status: 'queued', source: 'portal_link', createdAt: ago(3 * DAY), payload: text });
    const plain = await outbox({ status: 'sent', createdAt: ago(3 * DAY) });
    expect(await purge()).toEqual({ ...ZERO, scrubbed: 2 });

    const row = async (id: number) => (await q<{ payload: any; alt_payload: any; updated_at: Date }>(`select payload, alt_payload, updated_at from wa_outbox where id = $1`, [id]))[0]!;
    const o = await row(old);
    expect(o.payload).toEqual({ type: 'text', text: { body: `ادخل إلى البوابة: ${loginLink('…')} مع تحيات المركز` } });
    expect(o.alt_payload.template.components[0].parameters[0]).toEqual({ type: 'text', parameter_name: 'link', text: loginLink('…') });
    expect(o.alt_payload.template.name).toBe('ecms_portal_link_v1');
    expect(o.updated_at.toISOString()).toBe(updatedAt.toISOString()); // the 30-day clock does not move
    expect(JSON.stringify((await row(failed)).payload)).not.toContain(TOKEN);
    for (const id of [young, live]) expect(JSON.stringify(await row(id))).toContain(TOKEN); // a live link, a send not done
    expect((await row(plain)).payload).toEqual({ type: 'text', text: { body: 'نص' } });
    // masked once: the next run finds nothing
    expect(await purge()).toEqual(ZERO);
  });

  it('R25 conversations: 12 months after the last message, objects removed first, then messages, media, outbox; the rest untouched', async () => {
    // expired: two stored objects, a pending media row (no object), messages, a terminal outbox row, a reminder
    const old = await conversation(monthsAgo(12, -SEC));
    const m1 = await media(old);
    const m2 = await media(old);
    await media(old, { key: null });
    const msg = await message(old, { mediaId: m1.id, at: monthsAgo(13) });
    await message(old, { mediaId: m2.id, at: monthsAgo(12, -SEC) });
    const reminder = await reminderOf(msg);
    await outbox({ status: 'sent', conversationId: old, createdAt: monthsAgo(12, -DAY), updatedAt: ago(10 * DAY) });
    // just inside: kept with its object
    const young = await conversation(monthsAgo(12, SEC));
    const m3 = await media(young);
    await message(young, { mediaId: m3.id, at: monthsAgo(12, SEC) });
    // expired, but a send is still queued for it: waits
    const busy = await conversation(monthsAgo(14));
    const m4 = await media(busy);
    await outbox({ status: 'queued', conversationId: busy, createdAt: ago(60 * SEC) });
    // the center's own records
    const phone = nextPhone();
    await q(`insert into wa_optouts (phone_e164, source, at) values ($1, 'keyword', $2)`, [phone, iso(monthsAgo(20))]);
    await q(`insert into wa_templates (kind, language, name, set_version, category, status, updated_at) values ('absence', 'ar', 'ecms_absence_v1', 1, 'UTILITY', 'approved', $1)`, [iso(monthsAgo(20))]);
    await q(`update wa_settings set daily_cap = 500, updated_at = $1`, [iso(monthsAgo(20))]);

    expect(await purge()).toEqual({ ...ZERO, conversations: 1, objects: 2 });
    expect(await ids('wa_conversations')).toEqual([young, busy].sort((a, b) => a - b));
    expect(await count('wa_messages', `conversation_id = ${old}`)).toBe(0);
    expect(await count('wa_media', `conversation_id = ${old}`)).toBe(0);
    expect(await count('wa_outbox', `conversation_id = ${old}`)).toBe(0);
    expect([await exists(m1.key!), await exists(m2.key!)]).toEqual([false, false]);
    expect([await exists(m3.key!), await exists(m4.key!)]).toEqual([true, true]);
    expect(await count('wa_media')).toBe(2);
    expect(await q(`select id, wa_message_id from reminder_log`)).toEqual([{ id: reminder, wa_message_id: null }]);
    expect(await count('wa_optouts')).toBe(1);
    expect(await count('wa_templates')).toBe(1);
    expect((await q<{ daily_cap: number }>(`select daily_cap from wa_settings`))[0]!.daily_cap).toBe(500);
    // idempotent: nothing more the same day
    expect(await purge()).toEqual(ZERO);
    // the send went out (terminal): the conversation follows at the next run (its outbox row with it)
    await q(`update wa_outbox set status = 'sent', updated_at = $1 where conversation_id = $2`, [iso(NOW), busy]);
    expect(await purge()).toEqual({ ...ZERO, conversations: 1, objects: 1 });
    expect(await exists(m4.key!)).toBe(false);
    expect(await count('wa_outbox')).toBe(0);
  });

  it('R25 a message arriving while its old conversation is purged keeps the conversation (the DELETE re-checks)', async () => {
    const c = await conversation(monthsAgo(13));
    const m = await media(c);
    await message(c, { mediaId: m.id, at: monthsAgo(13) });
    // the store's delete is where the race happens: a new inbound message touches the conversation meanwhile
    const racing: ObjectStore = Object.assign(Object.create(store) as ObjectStore, {
      delete: async (keys: readonly string[]) => {
        await store.delete(keys);
        await q(`update wa_conversations set last_message_at = $1 where id = $2`, [iso(NOW), c]);
        await message(c, { at: NOW });
      },
    });
    expect(await purge(NOW, { store: racing })).toEqual({ ...ZERO, objects: 1 });
    expect(await ids('wa_conversations')).toEqual([c]);
    expect(await count('wa_messages', `conversation_id = ${c}`)).toBe(2);
    expect(await q(`select media_id from wa_messages where kind = 'image'`)).toEqual([{ media_id: null }]); // its file was past 12 months
  });

  /* ------------------------------------------------------------------ objects before rows */

  it('an object the store does not remove keeps its row and its conversation (the run throws, counts kept); the next run finishes', async () => {
    const c = await conversation(monthsAgo(13));
    const stuck = await media(c);
    const fine = await media(c);
    const other = await conversation(monthsAgo(13));
    const free = await media(other);
    const deaf: ObjectStore = Object.assign(Object.create(store) as ObjectStore, {
      delete: (keys: readonly string[]) => store.delete(keys.filter((k) => k !== stuck.key)),
    });
    const e = await failure(purge(NOW, { store: deaf }));
    expect(e.counts).toEqual({ ...ZERO, conversations: 1, objects: 2, objectsLeft: 1, done: false });
    expect(e.message).toMatch(/wa_conversations: 1 storage object\(s\) could not be removed/);
    expect(await ids('wa_conversations')).toEqual([c]);
    expect(await q(`select id from wa_media`)).toEqual([{ id: stuck.id }]);
    expect([await exists(stuck.key!), await exists(fine.key!), await exists(free.key!)]).toEqual([true, false, false]);
    expect(await purge()).toEqual({ ...ZERO, conversations: 1, objects: 1 });
    expect(await exists(stuck.key!)).toBe(false);
  });

  it('a store that removes nothing, or cannot prove an object gone (head fails): rows kept, the other rules still run', async () => {
    const c = await conversation(monthsAgo(13));
    const m = await media(c);
    const old = await otpSend(ago(8 * DAY));
    // the bucket does not delete: nothing removed, the run says so, the row rules ran anyway
    const down: ObjectStore = Object.assign(Object.create(store) as ObjectStore, { delete: async () => undefined });
    const e1 = await failure(purge(NOW, { store: down }));
    expect(e1.counts).toEqual({ ...ZERO, otpSends: 1, objectsLeft: 1, done: false });
    expect(e1.message).toMatch(/wa_conversations: the private store removed none of 1 object/);
    expect(await ids('wa_otp_sends')).not.toContain(old);
    expect([await exists(m.key!), await count('wa_media', `id = ${m.id}`)]).toEqual([true, 1]);
    // the delete went through but the store cannot answer whether it did: still not proven, the row stays
    const blind: ObjectStore = Object.assign(Object.create(store) as ObjectStore, { head: async () => { throw new Error('timeout'); } });
    const e2 = await failure(purge(NOW, { store: blind }));
    expect(e2.counts).toMatchObject({ conversations: 0, objects: 0, objectsLeft: 1 });
    expect([await exists(m.key!), await count('wa_media', `id = ${m.id}`)]).toEqual([false, 1]);
    // an object already gone is proven gone at the next run: the rows follow
    expect(await purge()).toEqual({ ...ZERO, conversations: 1, objects: 1 });
  });

  it('a key outside the center\'s prefix is never deleted: the row loses it, the conversation goes', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const c = await conversation(monthsAgo(13));
      const foreign = await media(c, { key: nextKey('t8/wa/') }); // another center's object
      const own = await media(c);
      expect(await purge()).toEqual({ ...ZERO, conversations: 1, objects: 1 });
      expect(await exists(foreign.key!)).toBe(true);
      expect(await exists(own.key!)).toBe(false);
      expect(warn.mock.calls.map((x) => String(x[0])).join('\n')).toContain('outside the center prefix');
    } finally {
      warn.mockRestore();
    }
  });

  /* ------------------------------------------------------------------ the bounds */

  it('bounded: rows in batches, batches per run, the time budget; the next run goes on', async () => {
    for (let i = 0; i < 5; i++) await otpSend(ago(8 * DAY));
    for (let i = 0; i < 3; i++) await event({ receivedAt: ago(9 * DAY), processedAt: ago(8 * DAY) });
    const first = await purge(NOW, { batchSize: 2, maxBatches: 2 });
    expect(first).toEqual({ ...ZERO, otpSends: 4, webhookEvents: 3, done: false });
    expect(await purge(NOW, { batchSize: 2, maxBatches: 2 })).toEqual({ ...ZERO, otpSends: 1 });

    // the budget: spent before anything starts → nothing done, not done
    await otpSend(ago(8 * DAY));
    await conversation(monthsAgo(13));
    let t = 0;
    const spent = await purge(NOW, { budgetMs: 10, clock: () => (t += 20) });
    expect(spent).toEqual({ ...ZERO, done: false });
    expect(await purge()).toEqual({ ...ZERO, otpSends: 1, conversations: 1 });
  });

  it('bounded: at most objectBatch objects and conversationBatch conversations a batch; a big conversation takes several', async () => {
    const big = await conversation(monthsAgo(13));
    const bigMedia = [];
    for (let i = 0; i < 7; i++) bigMedia.push(await media(big));
    const small: number[] = [];
    for (let i = 0; i < 3; i++) small.push(await conversation(monthsAgo(14)));
    const deletes: number[] = [];
    const counting: ObjectStore = Object.assign(Object.create(store) as ObjectStore, {
      delete: async (keys: readonly string[]) => {
        deletes.push(keys.length);
        await store.delete(keys);
      },
    });
    // batches of 2 conversations, 3 objects: the 3 small ones go first (older), then the big one in three batches
    const r1 = await purge(NOW, { store: counting, conversationBatch: 2, objectBatch: 3, mediaRowChunk: 2, maxBatches: 2 });
    expect(r1).toEqual({ ...ZERO, conversations: 3, objects: 3, done: false });
    expect(deletes).toEqual([3]);
    expect(await ids('wa_conversations')).toEqual([big]);
    const r2 = await purge(NOW, { store: counting, conversationBatch: 2, objectBatch: 3, mediaRowChunk: 2 });
    expect(r2).toEqual({ ...ZERO, conversations: 1, objects: 4 });
    expect(deletes).toEqual([3, 3, 1]);
    for (const m of bigMedia) expect(await exists(m.key!)).toBe(false);
    expect(small).toHaveLength(3);
  });

  it('a batch that meets a lock gives up (lock_timeout) without stopping the other rules', async () => {
    const locked = await otpSend(ago(8 * DAY));
    const event1 = await event({ receivedAt: ago(9 * DAY), processedAt: ago(8 * DAY) });
    const holder = await pool.connect();
    try {
      await holder.query('begin');
      await holder.query('select id from wa_otp_sends where id = $1 for update', [locked]);
      const e = await failure(purge());
      expect(e.message).toMatch(/wa_otp_sends: .*lock timeout/i);
      expect(e.counts).toMatchObject({ webhookEvents: 1, otpSends: 0, done: false });
      expect(await ids('wa_webhook_events')).not.toContain(event1);
    } finally {
      await holder.query('rollback').catch(() => undefined);
      holder.release();
    }
    expect(await purge()).toEqual({ ...ZERO, otpSends: 1 });
  }, 20_000);

  it('the bounds are the documented ones', () => {
    expect(WA_RETENTION).toMatchObject({
      chatMonths: 12, webhookEventDays: 7, outboxDays: 30, tokenScrubHours: 24, otpSendDays: 7, batchSize: 2000, conversationBatch: 50,
      objectBatch: 100, mediaRowChunk: 25, maxBatches: 50, budgetMs: 20_000, lockTimeout: '2s', statementTimeout: '15s',
    });
  });

  /* ------------------------------------------------------------------ Spaces (once S1's store is in the tree) */

  describe.skipIf(!spacesBuilt)('with MEDIA_STORAGE=spaces (the fake Spaces)', () => {
    beforeEach(() => {
      s3.fake.reset();
      setMediaStorageForTests('spaces');
      store = privateMedia();
    });
    afterEach(() => setMediaStorageForTests(null));

    it('objects of an expired conversation leave the bucket (private/<key>) before its rows; others stay', async () => {
      const c = await conversation(monthsAgo(13));
      const a = await media(c);
      const b = await media(c);
      const young = await conversation(monthsAgo(2));
      const keep = await media(young);
      // a public image beside the inbox's files: retention never touches it
      await publicMedia().put('p/aa/neighbour.webp', Buffer.from('RIFF'), { contentType: 'image/webp' });
      expect(s3.fake.objectList('private/').map((o) => o.key).sort()).toEqual([a.key, b.key, keep.key].map((k) => `private/${k}`).sort());
      expect(await purge(NOW)).toEqual({ ...ZERO, conversations: 1, objects: 2 });
      expect(s3.fake.objectList('private/').map((o) => o.key)).toEqual([`private/${keep.key}`]);
      expect(s3.fake.objectList('files/')).toHaveLength(1);
      expect(await ids('wa_conversations')).toEqual([young]);
    });

    it('a bucket refusing deletes: nothing removed, every row kept; the next run (bucket back) finishes', async () => {
      const c = await conversation(monthsAgo(13));
      const a = await media(c);
      s3.fake.faults.push({ op: 'delete', kind: 'http500', times: 50 });
      const e = await failure(purge(NOW));
      expect(e.counts).toMatchObject({ conversations: 0, objects: 0, objectsLeft: 1 });
      expect(await count('wa_media')).toBe(1);
      expect(s3.fake.objectList('private/').map((o) => o.key)).toEqual([`private/${a.key}`]);
      s3.fake.faults.length = 0;
      expect(await purge(NOW)).toEqual({ ...ZERO, conversations: 1, objects: 1 });
      expect(s3.fake.objectList('private/')).toEqual([]);
    });

  });

  it('LocalStore is the default private store here (files 0600 under the temporary root)', () => {
    expect(privateMedia()).toBeInstanceOf(LocalStore);
    expect(privateMedia().visibility).toBe('private');
  });
});
