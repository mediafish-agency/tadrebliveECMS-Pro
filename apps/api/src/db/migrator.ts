/**
 * Drizzle migrations for the platform DB and every center DB.
 * - Each DB is migrated under pg_advisory_lock (advisory locks are per database, so one key is enough).
 * - Migrations folder is resolved from this file: src/db → ../../drizzle and dist/db → ../../drizzle,
 *   so it works from sources (vitest), from dist/ and from the staged release.
 * - schema_version = `when` of the last journal entry; the tenancy middleware answers 503 'tenant_upgrading'
 *   for a center whose schema_version is behind.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { eq, inArray } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { env } from '../config/env.js';
import { baseConn, pg } from './pg.js';
import { platformDb } from './platform-db.js';
import { tenants } from './platform.schema.js';
import type { TenantRecord } from './types.js';

export type DbKind = 'platform' | 'tenant';

const LOCK_KEY = 727001;
const MIGRATIONS_ROOT = fileURLToPath(new URL('../../drizzle/', import.meta.url));

export function migrationsFolder(kind: DbKind): string {
  return MIGRATIONS_ROOT + kind;
}

interface Journal {
  entries: { idx: number; when: number; tag: string }[];
}

const latestCache = new Map<DbKind, number>();
/** `when` of the newest migration in drizzle/<kind>/meta/_journal.json (0 when there is none). */
export function latestSchemaVersion(kind: DbKind): number {
  let v = latestCache.get(kind);
  if (v === undefined) {
    const journal = JSON.parse(readFileSync(`${migrationsFolder(kind)}/meta/_journal.json`, 'utf8')) as Journal;
    v = journal.entries.reduce((max, e) => Math.max(max, e.when), 0);
    latestCache.set(kind, v);
  }
  return v;
}

/** Apply pending migrations to `dbName`; returns the resulting schema version. */
export async function migrateDb(dbName: string, kind: DbKind): Promise<number> {
  const client = new pg.Client({ ...baseConn(), database: dbName, application_name: 'ecms-migrate' });
  client.on('error', () => undefined);
  await client.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [LOCK_KEY]);
    await client.query("SET statement_timeout = 0; SET lock_timeout = '10s'; SET client_min_messages = warning");
    await migrate(drizzle({ client }), { migrationsFolder: migrationsFolder(kind) });
    return latestSchemaVersion(kind);
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY]).catch(() => undefined);
    await client.end().catch(() => undefined);
  }
}

/** The shared local dev platform database: tests never migrate it (they use test/platform/platform-test-db.ts). */
const SHARED_DEV_PLATFORM_DB = 'ecms_platform';

export function migratePlatform(): Promise<number> {
  const db = env().PLATFORM_DB;
  // a spec that migrated the shared dev DB would apply an unreleased migration to every worktree using it
  if (process.env['VITEST'] && db === SHARED_DEV_PLATFORM_DB) {
    return Promise.reject(new Error(`tests must not migrate the shared '${db}' database: use test/platform/platform-test-db.ts`));
  }
  return migrateDb(db, 'platform');
}

/** Migrate one center DB and record schema_version / migrated_at / migration_error on its tenants row. */
export async function migrateTenant(t: Pick<TenantRecord, 'id' | 'dbName'>): Promise<number> {
  const pdb = platformDb();
  try {
    const version = await migrateDb(t.dbName, 'tenant');
    await pdb.update(tenants)
      .set({ schemaVersion: version, migratedAt: new Date(), migrationError: null, updatedAt: new Date() })
      .where(eq(tenants.id, t.id));
    return version;
  } catch (e) {
    await pdb.update(tenants).set({ migrationError: errorText(e), updatedAt: new Date() }).where(eq(tenants.id, t.id));
    throw e;
  }
}

export interface MigrateAllResult {
  platformVersion: number;
  migrated: string[];
  failed: { slug: string; error: string }[];
}

/** Platform first, then every active/suspended center, `concurrency` at a time. Failures do not stop the others. */
export async function migrateAll(opts: { concurrency?: number; log?: (line: string) => void } = {}): Promise<MigrateAllResult> {
  const log = opts.log ?? (() => undefined);
  const platformVersion = await migratePlatform();
  log(`platform migrated (version ${platformVersion})`);
  const list = await platformDb().select().from(tenants).where(inArray(tenants.status, ['active', 'suspended']));
  const result: MigrateAllResult = { platformVersion, migrated: [], failed: [] };
  await mapLimit(list, opts.concurrency ?? 2, async (t) => {
    try {
      const v = await migrateTenant(t);
      result.migrated.push(t.slug);
      log(`tenant ${t.slug} migrated (version ${v})`);
    } catch (e) {
      result.failed.push({ slug: t.slug, error: errorText(e) });
      log(`tenant ${t.slug} FAILED: ${errorText(e)}`);
    }
  });
  return result;
}

async function mapLimit<T>(items: readonly T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) await fn(items[next++]!);
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
}

export function errorText(e: unknown): string {
  if (e instanceof Error) {
    const cause = (e as { cause?: unknown }).cause;
    return cause instanceof Error && cause.message !== e.message ? `${e.message}: ${cause.message}` : e.message;
  }
  return String(e);
}
