/**
 * What a wipe reads before the drop and how the rebuild starts above it (platform/wipe/wipe-facts.ts; center-wipe.ts),
 * against throw-away center databases `ecms_t_wf…` on the local docker Postgres (5433; dropped after):
 *  - readWipeFacts: the owner by ownerByMobile's rules (the registered owner phone; the signed-in owner's own id, refused
 *    for a staff id; the oldest owner when the phone names nobody), the highest token_version, every sequence's last
 *    value, the video prefixes (`lrn/v/<hex>/` of every attempt), the counts — read-only;
 *  - applySeqFloors on a freshly migrated database: the seeded owner's id is above every old id, and a rerun after the
 *    seed never moves a sequence back.
 * Skipped when the database is not reachable.
 */
import '../../core/test-env.js';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrateDb } from '../../../src/db/migrator.js';
import * as tenantSchema from '../../../src/db/tenant.schema.js';
import type { TenantConn, TenantDb } from '../../../src/db/types.js';
import { seedTenant } from '../../../src/platform/tenant-seed.js';
import { applySeqFloors, readWipeFacts } from '../../../src/platform/wipe/wipe-facts.js';

const ADMIN_DB = process.env.PLATFORM_DB ?? 'ecms_platform';
const conn = { host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD };
const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const OLD = `ecms_t_wfa${suffix}`;
const NEW = `ecms_t_wfb${suffix}`;
const HEX = 'c'.repeat(32);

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
  for (const d of [OLD, NEW]) await c.query(`CREATE DATABASE ${c.escapeIdentifier(d)}`);
  return true;
}).catch(() => false);

const pools: pg.Pool[] = [];
const open = (database: string): TenantDb & { $client: pg.Pool } => {
  const pool = new pg.Pool({ ...conn, database, max: 2 });
  pool.on('error', () => undefined);
  pools.push(pool);
  return Object.assign(drizzle({ client: pool, schema: tenantSchema, casing: 'snake_case' }), { $client: pool });
};

describe.skipIf(!up)('wipe facts and sequence floors (integration)', () => {
  let old: ReturnType<typeof open>;
  let ownerId = 0;
  let staffId = 0;
  let maxUserId = 0;

  beforeAll(async () => {
    await migrateDb(OLD, 'tenant');
    old = open(OLD);
    await seedTenant(old, { nameAr: 'مركز قديم', nameEn: null, owner: { name: 'المالك', phone: '+201012345678', passwordHash: 'scrypt$old', lang: 'en' } });
    const ex = (q: string) => old.$client.query(q);
    ownerId = Number((await ex(`select id from users where is_owner`)).rows[0].id);
    for (let i = 0; i < 3; i++) {
      await ex(`insert into users (name, login, phone, password_hash, token_version) values ('موظف ${i}', '0111111111${i}', '+20111111111${i}', 'scrypt$s', ${i + 5})`);
    }
    staffId = Number((await ex(`select max(id) as id from users`)).rows[0].id);
    await ex(`delete from users where id = ${staffId}`); // the sequence keeps the highest id ever given
    maxUserId = staffId;
    staffId -= 1;
    await ex(`insert into lrn_media (kind, title, cdn_prefix) values ('video', 'v1', 'lrn/v/${HEX}/a2'), ('pdf', 'd1', null), ('video', 'v2', 'lrn/v/bad/a1')`);
  }, 60_000);

  afterAll(async () => {
    for (const p of pools) await p.end().catch(() => undefined);
    await admin(async (c) => {
      for (const d of [OLD, NEW]) await c.query(`DROP DATABASE IF EXISTS ${c.escapeIdentifier(d)} WITH (FORCE)`).catch(() => undefined);
    });
  }, 60_000);

  it('reads the registered owner, the token and sequence floors, the video prefixes and the counts', async () => {
    const f = await readWipeFacts(OLD, { ownerPhone: '+201012345678' });
    expect(f.owner).toEqual({ id: ownerId, name: 'المالك', phone: '+201012345678', passwordHash: 'scrypt$old', lang: 'en' });
    expect(f.tokenVersionMax).toBe(6);
    expect(f.seqFloors['public.users_id_seq']).toBe(maxUserId);
    expect(f.seqFloors['public.roles_id_seq']).toBeGreaterThanOrEqual(7);
    for (const k of Object.keys(f.seqFloors)) expect(k).toMatch(/^public\.[a-z0-9_]+$/);
    expect(f.videoPrefixes).toEqual([`lrn/v/${HEX}/`]);
    expect(f.counts).toEqual({ students: 0, groups: 0, staff: 2, payments: 0, lessons: 0, videos: 2 });
  });

  it('the owner’s own reset names the owner; a staff id names nobody; an unknown phone falls back to the oldest owner', async () => {
    expect((await readWipeFacts(OLD, { ownerUserId: ownerId })).owner?.id).toBe(ownerId);
    expect((await readWipeFacts(OLD, { ownerUserId: staffId })).owner).toBeNull();
    expect((await readWipeFacts(OLD, { ownerPhone: '+201099999999' })).owner?.id).toBe(ownerId);
    expect((await readWipeFacts(OLD, {})).owner?.id).toBe(ownerId);
  });

  it('a rebuilt database starts above every old id, and a rerun never lowers a sequence', async () => {
    const f = await readWipeFacts(OLD, { ownerPhone: '+201012345678' });
    await migrateDb(NEW, 'tenant');
    const db = open(NEW);
    expect(await applySeqFloors(db as unknown as TenantConn, { ...f.seqFloors, 'public.no_such_seq': 5, 'bad name': 3 })).toBeGreaterThan(0);
    await seedTenant(db, { nameAr: 'مركز', nameEn: null, owner: { ...f.owner!, tokenVersion: f.tokenVersionMax + 1 } });
    const [owner] = (await db.$client.query(`select id, token_version from users where is_owner`)).rows as { id: number; token_version: number }[];
    expect(Number(owner!.id)).toBeGreaterThan(maxUserId);
    expect(owner!.token_version).toBe(7);
    const [role] = (await db.$client.query(`select min(id) as id from roles`)).rows as { id: number }[];
    expect(Number(role!.id)).toBeGreaterThan(f.seqFloors['public.roles_id_seq']!);
    // after the seed: the floors again change nothing (greatest of the floor and the current value)
    const before = (await db.$client.query(`select last_value from pg_sequences where sequencename = 'users_id_seq'`)).rows[0].last_value;
    await applySeqFloors(db as unknown as TenantConn, f.seqFloors);
    expect((await db.$client.query(`select last_value from pg_sequences where sequencename = 'users_id_seq'`)).rows[0].last_value).toBe(before);
  });
});
