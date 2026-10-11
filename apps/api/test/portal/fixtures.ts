/**
 * The p4-0 portal specs' world (real local Postgres, docker :5433): a throw-away platform database (platform-test-db.ts:
 * PLATFORM_DB points at it before anything reads env()) and a throw-away center database `ecms_t_p4<run>` migrated with
 * the real migrations (0014 included), with the seeded roles, staff users of each role, a student whose guardian phone
 * is PHONE, and a portal identity for PHONE. Two tenant records (ids 1 and 2) share that database: center 2 exists only
 * to carry another audience. Everything is dropped by end(). Import this module FIRST in a spec.
 */
import { ADMIN_DB } from './admin-db.js';
import { createTestPlatformDb, dropTestPlatformDb } from '../platform/platform-test-db.js';
import { drizzle } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import { SEEDED_ROLES } from '@ecms/shared';
import { migrateDb } from '../../src/db/migrator.js';
import * as tenantSchema from '../../src/db/tenant.schema.js';
import type { TenantDb, TenantRecord } from '../../src/db/types.js';
import { pgArray } from '../../src/modules/billing/sql.js';

export const RUN = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
export const TENANT_DB = `ecms_t_p4${RUN}`;
export const PHONE = '+201012345678';
export const OTHER_PHONE = '+201112345678';

const conn = (database: string) => ({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD, database });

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

export const tenantRecord = (id: number, access: 'full' | 'read_only' | 'billing_only' = 'full'): TenantRecord => ({
  id, slug: `p4c${id}`, nameAr: `مركز البوابة ${id}`, nameEn: `Portal center ${id}`, dbName: TENANT_DB, status: 'active', access,
} as unknown as TenantRecord);

export interface PortalWorld {
  up: boolean;
  db: TenantDb;
  pool: pg.Pool;
  users: Record<'owner' | 'admin' | 'secretary' | 'teacher' | 'accountant', number>;
  studentId: number;
  identityId: number;
  end(): Promise<void>;
}

export async function openPortalWorld(): Promise<PortalWorld> {
  const up = await createTestPlatformDb();
  if (!up) return { up: false } as PortalWorld;
  await admin((c) => c.query(`CREATE DATABASE ${c.escapeIdentifier(TENANT_DB)} TEMPLATE template0 ENCODING 'UTF8' LOCALE_PROVIDER builtin BUILTIN_LOCALE 'C.UTF-8'`));
  await migrateDb(TENANT_DB, 'tenant');
  const pool = new pg.Pool({ ...conn(TENANT_DB), max: 4 });
  const db = drizzle({ client: pool, schema: tenantSchema, casing: 'snake_case' }) as TenantDb;
  await db.execute(sql`insert into center_settings (id, name_ar, name_en) values (1, 'مركز النور', 'Al Nour Center') on conflict do nothing`);
  for (const r of SEEDED_ROLES) {
    await db.execute(sql`insert into roles (key, name_ar, name_en, permissions, is_system) values (${r.key}, ${r.nameAr}, ${r.nameEn}, ${pgArray(r.permissions)}::text[], true)`);
  }
  const users = {} as PortalWorld['users'];
  for (const key of ['owner', 'admin', 'secretary', 'teacher', 'accountant'] as const) {
    const id = ((await db.execute(sql`insert into users (name, login, password_hash, is_owner) values (${key}, ${`${key}${RUN}`}, 'x', ${key === 'owner'}) returning id`)).rows[0] as { id: number }).id;
    await db.execute(sql`insert into user_roles (user_id, role_id) select ${id}, id from roles where key = ${key}`);
    users[key] = id;
  }
  const studentId = ((await db.execute(sql`insert into students (code, name_ar, guardian_phone) values ('ST00001', 'يوسف أحمد', ${PHONE}) returning id`)).rows[0] as { id: number }).id;
  const identityId = ((await db.execute(sql`insert into portal_identities (phone_e164) values (${PHONE}) returning id`)).rows[0] as { id: number }).id;
  return {
    up, db, pool, users, studentId, identityId,
    async end() {
      await pool.end().catch(() => undefined);
      await admin(async (c) => {
        for (let attempt = 1; ; attempt++) {
          try {
            await c.query(`DROP DATABASE IF EXISTS ${c.escapeIdentifier(TENANT_DB)} WITH (FORCE)`);
            return;
          } catch (e) {
            if ((e as { code?: string }).code !== '42501' || attempt >= 10) throw e;
            await new Promise((r) => setTimeout(r, 300 * attempt));
          }
        }
      });
      await dropTestPlatformDb();
    },
  };
}
