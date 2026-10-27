/**
 * The safety dump of a center's database before a wipe (center-wipe.ts; the `dump` step — a HARD gate: nothing is
 * deleted without a verified dump; Terms §8 «deleted only after a copy is taken»), and the hourly prune.
 *
 * safetyDump(t, wipeId):
 *  1. the folder (WIPE_DUMP_DIR; config/env.ts wipeDumpDirOf: never FILES_DIR nor the private media root) is created 0700
 *     (and put back to 0700);
 *  2. a disk check first: free space ≥ the database's size + 1 GiB, else `dump_low_disk` (nothing written);
 *  3. `nice -n 10 pg_dump -Fc -Z6 --no-owner -f <tmp>` — the connection in PG* environment variables (never an argument,
 *     never logged; TLS as the API's own: DB_SSL=require + DB_SSL_CA → verify-ca), WIPE_PG_BIN_DIR's binaries when set,
 *     killed after 30 minutes;
 *  4. verified: `pg_restore --list <tmp>` must succeed and list a table;
 *  5. fsync, chmod 0600, rename to the final name `<db>.w<wipe id>.<UTC stamp>.dump` (tenant_wipes_dump_file_chk), fsync
 *     the folder. Any failure removes the temp file and throws.
 * pruneSafetyDumps() (hourly, wipe.jobs.ts): the dumps whose `dump_expires_at` passed are deleted and their rows marked
 * (`dump_deleted_at`); temp files older than the dump's timeout and finished dumps no row knows (a crash between the
 * rename and the row) older than the keep are deleted too. Every path is checked before it is touched: a plain file (no
 * symlink), its base name one of the two shapes, its real path inside the folder.
 * Nothing here ever logs a password, a connection string or a path outside the folder.
 */
import { spawn } from 'node:child_process';
import { chmod, lstat, mkdir, open, readdir, realpath, rename, rm, statfs } from 'node:fs/promises';
import { basename, join, resolve, sep } from 'node:path';
import { Logger } from '@nestjs/common';
import { WIPE_DUMP_KEEP_DAYS } from '@ecms/shared';
import { and, eq, isNotNull, isNull, lte, sql } from 'drizzle-orm';
import { env, wipeDumpDirOf } from '../../config/env.js';
import { platformDb } from '../../db/platform-db.js';
import { tenantWipes } from '../../db/platform.schema.js';
import type { TenantRecord } from '../../db/types.js';
import { assertTenantDbName } from './db-guard.js';

const log = new Logger('SafetyDump');

/** A finished dump's base name (= tenant_wipes_dump_file_chk). */
export const DUMP_FILE_RE = /^ecms_[a-z0-9_]{1,60}\.w[0-9]{1,10}\.[0-9]{8}T[0-9]{6}Z\.dump$/;
/** A dump being written. */
export const DUMP_TMP_RE = /^\.ecms_[a-z0-9_]{1,60}\.w[0-9]{1,10}\.[0-9]{8}T[0-9]{6}Z\.dump\.tmp$/;

export const DUMP_TIMEOUT_MS = 30 * 60_000;
/** Free space beyond the database's size. */
export const DUMP_HEADROOM_BYTES = 1024 ** 3;

export class SafetyDumpError extends Error {
  constructor(readonly code: 'dump_low_disk' | 'dump_failed' | 'dump_unverified' | 'dump_timeout', detail: string) {
    super(`${code}: ${detail}`);
    this.name = 'SafetyDumpError';
  }
}

/** Test seams: the folder, the disk check and the binaries (null = the env's again). */
let dirOverride: string | null = null;
let freeBytesOverride: ((dir: string) => Promise<number>) | null = null;
let timeoutOverride: number | null = null;
let binDirOverride: string | null = null;
export function setSafetyDumpForTests(o: { dir?: string | null; freeBytes?: ((dir: string) => Promise<number>) | null; timeoutMs?: number | null; binDir?: string | null }): void {
  if (o.dir !== undefined) dirOverride = o.dir;
  if (o.freeBytes !== undefined) freeBytesOverride = o.freeBytes;
  if (o.timeoutMs !== undefined) timeoutOverride = o.timeoutMs;
  if (o.binDir !== undefined) binDirOverride = o.binDir;
}

/** The folder of the safety dumps (absolute). */
export function safetyDumpDir(): string {
  return resolve(dirOverride ?? wipeDumpDirOf(env()));
}

const bin = (name: 'pg_dump' | 'pg_restore'): string => {
  const dir = binDirOverride ?? env().WIPE_PG_BIN_DIR;
  return dir ? join(dir, name) : name;
};

/** The PG* variables of a connection to `dbName` (the API's own credentials and TLS). */
function pgEnv(dbName: string): NodeJS.ProcessEnv {
  const e = env();
  const out: NodeJS.ProcessEnv = {
    PATH: process.env['PATH'] ?? '/usr/bin:/bin', LANG: 'C.UTF-8',
    PGHOST: e.DB_HOST, PGPORT: String(e.DB_PORT), PGUSER: e.DB_USER, PGPASSWORD: e.DB_PASSWORD, PGDATABASE: dbName, PGAPPNAME: 'ecms-safety-dump',
    PGCONNECT_TIMEOUT: '15',
  };
  if (e.DB_SSL === 'require') {
    out['PGSSLMODE'] = e.DB_SSL_CA ? 'verify-ca' : 'require';
    if (e.DB_SSL_CA) out['PGSSLROOTCERT'] = e.DB_SSL_CA;
  } else out['PGSSLMODE'] = 'disable';
  return out;
}

/** Run a binary; resolves with its stdout, rejects with its exit code and the end of its stderr (never its env). */
function run(cmd: string, args: string[], o: { env: NodeJS.ProcessEnv; timeoutMs: number }): Promise<string> {
  return new Promise((resolve, reject) => {
    // its own process group: a timeout kills it and anything it started
    const child = spawn(cmd, args, { env: o.env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    let out = '';
    let err = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        if (child.pid) process.kill(-child.pid, 'SIGKILL');
      } catch {
        child.kill('SIGKILL');
      }
    }, o.timeoutMs);
    child.stdout.on('data', (d: Buffer) => {
      if (out.length < 1_000_000) out += d.toString('utf8');
    });
    child.stderr.on('data', (d: Buffer) => {
      err = (err + d.toString('utf8')).slice(-2000);
    });
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(new SafetyDumpError('dump_failed', `${basename(cmd)}: ${e.message}`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (timedOut) return reject(new SafetyDumpError('dump_timeout', `${basename(cmd)} ran past ${Math.round(o.timeoutMs / 1000)} s`));
      if (code === 0) return resolve(out);
      reject(new SafetyDumpError('dump_failed', `${basename(cmd)} exited ${code}: ${err.trim().split('\n').slice(-3).join(' | ')}`));
    });
  });
}

const stamp = (d: Date): string => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');

async function freeBytes(dir: string): Promise<number> {
  if (freeBytesOverride) return freeBytesOverride(dir);
  const s = await statfs(dir);
  return Number(s.bavail) * Number(s.bsize);
}

async function fsyncPath(path: string): Promise<void> {
  const fh = await open(path, 'r');
  try {
    await fh.sync();
  } finally {
    await fh.close();
  }
}

/** The folder, created 0700 (and kept so). */
async function ensureDir(): Promise<string> {
  const dir = safetyDumpDir();
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await chmod(dir, 0o700);
  return dir;
}

export interface SafetyDump {
  /** the base name in the folder */
  file: string;
  bytes: number;
}

/** Dump, verify and keep the center's database (see the file comment). `dbBytes`: pg_database_size, for the disk check. */
export async function safetyDump(t: Pick<TenantRecord, 'slug' | 'dbName'>, wipeId: number, dbBytes: number, now: Date = new Date()): Promise<SafetyDump> {
  assertTenantDbName(t);
  const dir = await ensureDir();
  const free = await freeBytes(dir);
  if (free < dbBytes + DUMP_HEADROOM_BYTES) throw new SafetyDumpError('dump_low_disk', `${free} bytes free, ${dbBytes + DUMP_HEADROOM_BYTES} needed`);
  const file = `${t.dbName}.w${wipeId}.${stamp(now)}.dump`;
  if (!DUMP_FILE_RE.test(file)) throw new SafetyDumpError('dump_failed', 'unexpected dump name');
  const tmp = join(dir, `.${file}.tmp`);
  const final = join(dir, file);
  const timeoutMs = timeoutOverride ?? DUMP_TIMEOUT_MS;
  try {
    await run('nice', ['-n', '10', bin('pg_dump'), '-Fc', '-Z6', '--no-owner', '-f', tmp], { env: pgEnv(t.dbName), timeoutMs });
    const toc = await run(bin('pg_restore'), ['--list', tmp], { env: { PATH: process.env['PATH'] ?? '/usr/bin:/bin', LANG: 'C.UTF-8' }, timeoutMs: 5 * 60_000 });
    if (!/\bTABLE\b/.test(toc)) throw new SafetyDumpError('dump_unverified', 'the archive lists no table');
    await fsyncPath(tmp);
    await chmod(tmp, 0o600);
    await rename(tmp, final);
    await fsyncPath(dir);
    const s = await lstat(final);
    log.log({ msg: 'safety dump written', slug: t.slug, wipeId, file, bytes: s.size });
    return { file, bytes: s.size };
  } catch (e) {
    await rm(tmp, { force: true }).catch(() => undefined);
    if (e instanceof SafetyDumpError) throw e;
    throw new SafetyDumpError('dump_failed', e instanceof Error ? e.message : String(e));
  }
}

/** The absolute path of a dump file in the folder, or null when it is not a plain file of either shape inside it. */
export async function safeDumpPath(name: string): Promise<string | null> {
  if (!DUMP_FILE_RE.test(name) && !DUMP_TMP_RE.test(name)) return null;
  const dir = safetyDumpDir();
  const path = join(dir, name);
  try {
    const st = await lstat(path);
    if (!st.isFile()) return null;
    const [realDir, real] = await Promise.all([realpath(dir), realpath(path)]);
    return real.startsWith(realDir + sep) && basename(real) === name ? path : null;
  } catch {
    return null;
  }
}

export interface PruneResult {
  expired: number;
  stray: number;
}

/** Delete the expired dumps and the stray files (see the file comment). Never throws for one file. */
export async function pruneSafetyDumps(now: Date = new Date()): Promise<PruneResult> {
  const out: PruneResult = { expired: 0, stray: 0 };
  const due = await platformDb().select({ id: tenantWipes.id, file: tenantWipes.dumpFile }).from(tenantWipes)
    .where(and(isNotNull(tenantWipes.dumpFile), isNull(tenantWipes.dumpDeletedAt), lte(tenantWipes.dumpExpiresAt, now)));
  for (const d of due) {
    const path = d.file ? await safeDumpPath(d.file) : null;
    try {
      if (path) await rm(path, { force: true });
      else if (d.file && DUMP_FILE_RE.test(d.file)) log.warn({ msg: 'expired safety dump not found (or not a plain file in the folder)', wipeId: d.id });
      await platformDb().update(tenantWipes).set({ dumpDeletedAt: now, updatedAt: now }).where(eq(tenantWipes.id, d.id));
      out.expired++;
    } catch (e) {
      log.warn({ msg: 'expired safety dump not deleted', wipeId: d.id, err: e instanceof Error ? e.message : String(e) });
    }
  }
  let names: string[];
  try {
    names = await readdir(safetyDumpDir());
  } catch {
    return out; // no folder yet: nothing was ever dumped
  }
  const known = new Set((await platformDb().select({ file: tenantWipes.dumpFile }).from(tenantWipes)
    .where(and(isNotNull(tenantWipes.dumpFile), isNull(tenantWipes.dumpDeletedAt)))).map((r) => r.file));
  const keepMs = WIPE_DUMP_KEEP_DAYS * 86_400_000;
  for (const name of names) {
    const tmp = DUMP_TMP_RE.test(name);
    if (!tmp && (!DUMP_FILE_RE.test(name) || known.has(name))) continue;
    const path = await safeDumpPath(name);
    if (!path) continue;
    try {
      const age = now.getTime() - (await lstat(path)).mtimeMs;
      if (age < (tmp ? (timeoutOverride ?? DUMP_TIMEOUT_MS) + 5 * 60_000 : keepMs)) continue;
      await rm(path, { force: true });
      out.stray++;
    } catch (e) {
      log.warn({ msg: 'stray safety dump file not deleted', err: e instanceof Error ? e.message : String(e) });
    }
  }
  if (out.expired || out.stray) log.log({ msg: 'safety dumps pruned', ...out });
  return out;
}

/** The size of the center's database (the disk check), through the platform connection. */
export async function databaseBytes(dbName: string): Promise<number> {
  const r = await platformDb().execute(sql`select pg_database_size(${dbName})::bigint as b`);
  return Number((r.rows[0] as { b: string | number }).b);
}
