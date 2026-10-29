/**
 * Throw-away platform database for platform-service integration tests: a fresh `ecms_platform_t_<id>` on the local
 * docker Postgres (5433), migrated with the real platform migrations (so it also exercises them), dropped afterwards.
 * Import this module FIRST: it points PLATFORM_DB (and PUBLIC_IP) at test values before anything reads env().
 */
import '../core/test-env.js';
import pg from 'pg';
import { migrateDb } from '../../src/db/migrator.js';
import { closePlatformDb } from '../../src/db/platform-db.js';

/** existing database used to CREATE / DROP the test database */
const ADMIN_DB = process.env.PLATFORM_DB ?? 'ecms_platform';
/** `TEST_DB_TAG` (optional, [a-z0-9]): a worktree's own mark in the name, `ecms_platform_t_<tag>_<id>` (parallel agents). */
const TAG = /^[a-z0-9]{1,12}$/.test(process.env['TEST_DB_TAG'] ?? '') ? `${process.env['TEST_DB_TAG']}_` : '';
export const TEST_PLATFORM_DB = `ecms_platform_t_${TAG}${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
export const TEST_PUBLIC_IP = '203.0.113.7';
process.env.PLATFORM_DB = TEST_PLATFORM_DB;
process.env.PUBLIC_IP = TEST_PUBLIC_IP;

function adminClient(): pg.Client {
  const c = new pg.Client({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD,
    database: ADMIN_DB, connectionTimeoutMillis: 2000,
  });
  c.on('error', () => undefined);
  return c;
}

/** Creates + migrates the test database; false when the local Postgres is not reachable (tests skip). */
export async function createTestPlatformDb(): Promise<boolean> {
  const c = adminClient();
  try {
    await c.connect();
  } catch {
    return false;
  }
  try {
    await c.query(`CREATE DATABASE ${c.escapeIdentifier(TEST_PLATFORM_DB)}`);
  } finally {
    await c.end().catch(() => undefined);
  }
  await migrateDb(TEST_PLATFORM_DB, 'platform');
  return true;
}

export async function dropTestPlatformDb(): Promise<void> {
  await closePlatformDb();
  const c = adminClient();
  await c.connect();
  try {
    // an autovacuum worker busy on the freshly migrated database has no role FORCE may terminate (42501
    // "permission denied to terminate process"): it finishes within moments, so try again
    for (let attempt = 1; ; attempt++) {
      try {
        await c.query(`DROP DATABASE IF EXISTS ${c.escapeIdentifier(TEST_PLATFORM_DB)} WITH (FORCE)`);
        break;
      } catch (e) {
        if ((e as { code?: string }).code !== '42501' || attempt >= 10) throw e;
        await new Promise((r) => setTimeout(r, 300 * attempt));
      }
    }
  } finally {
    await c.end().catch(() => undefined);
  }
}
