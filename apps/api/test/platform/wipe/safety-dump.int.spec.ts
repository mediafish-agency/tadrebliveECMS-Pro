/**
 * The safety dump (platform/wipe/safety-dump.ts; center-wipe.ts) with a FAKE pg_dump / pg_restore (shell scripts in a
 * temp folder, WIPE_PG_BIN_DIR's seam): the arguments (-Fc -Z6 --no-owner -f <tmp>, under nice) and the connection in
 * PG* variables only (the password never an argument); the folder 0700, the dump 0600 under its final name, no temp left;
 * a low disk refuses before pg_dump runs; a failed verify, a failed pg_dump and a timeout leave nothing. The hourly prune
 * (a throw-away platform DB for the tenant_wipes rows): expired dumps deleted and their rows marked, fresh ones kept, old
 * temp files and unknown old dumps deleted, anything else in the folder — and a symlink named like a dump — never
 * touched. Skipped when the database is not reachable (the prune part).
 */
import { createTestPlatformDb, dropTestPlatformDb } from '../platform-test-db.js';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { platformDb } from '../../../src/db/platform-db.js';
import { tenants, tenantWipes } from '../../../src/db/platform.schema.js';
import { DUMP_FILE_RE, pruneSafetyDumps, safetyDump, SafetyDumpError, setSafetyDumpForTests } from '../../../src/platform/wipe/safety-dump.js';

const root = mkdtempSync(join(tmpdir(), 'ecms-dump-'));
const bin = join(root, 'bin');
const dir = join(root, 'dumps');
const logFile = join(root, 'calls.log');
const T = { slug: 'dumpy', dbName: 'ecms_t_dumpy' };

/** A fake binary: records its arguments and the PG* variables, then does what MODE (an env file) says. */
function fakeBins(): void {
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'pg_dump'), `#!/usr/bin/env bash
mode=$(cat "${root}/mode" 2>/dev/null)
{ echo "pg_dump $*"; env | grep '^PG' | sort; } >> "${logFile}"
out=""; while [ $# -gt 0 ]; do [ "$1" = "-f" ] && out="$2"; shift; done
case "$mode" in
  fail) echo "pg_dump: error: connection to server failed" >&2; exit 1 ;;
  slow) sleep 5 ;;
esac
printf 'PGDMP-fake-archive' > "$out"
`);
  writeFileSync(join(bin, 'pg_restore'), `#!/usr/bin/env bash
mode=$(cat "${root}/mode" 2>/dev/null)
echo "pg_restore $*" >> "${logFile}"
[ "$mode" = "empty" ] && { echo "; Archive created at 2026-10-27"; exit 0; }
echo "; Archive created at 2026-10-27"
echo "215; 1259 16390 TABLE public students ecms_app"
`);
  chmodSync(join(bin, 'pg_dump'), 0o755);
  chmodSync(join(bin, 'pg_restore'), 0o755);
}
const mode = (m: string) => writeFileSync(join(root, 'mode'), m);
const calls = () => (existsSync(logFile) ? readFileSync(logFile, 'utf8') : '');

beforeAll(() => {
  fakeBins();
  setSafetyDumpForTests({ dir, binDir: bin, freeBytes: async () => 50 * 1024 ** 3 });
});
beforeEach(() => {
  rmSync(logFile, { force: true });
  mode('ok');
  setSafetyDumpForTests({ freeBytes: async () => 50 * 1024 ** 3, timeoutMs: null });
});
afterAll(() => {
  setSafetyDumpForTests({ dir: null, binDir: null, freeBytes: null, timeoutMs: null });
  rmSync(root, { recursive: true, force: true });
});

describe('safetyDump (a fake pg_dump)', () => {
  it('runs pg_dump -Fc -Z6 --no-owner -f <tmp> with the connection in PG* variables, verifies, keeps it 0600 in a 0700 folder', async () => {
    const d = await safetyDump(T, 42, 1_000, new Date('2026-10-27T10:15:00Z'));
    expect(d).toEqual({ file: 'ecms_t_dumpy.w42.20261027T101500Z.dump', bytes: 'PGDMP-fake-archive'.length });
    expect(DUMP_FILE_RE.test(d.file)).toBe(true);
    const log = calls();
    expect(log).toMatch(/^pg_dump -Fc -Z6 --no-owner -f \S+\/dumps\/\.ecms_t_dumpy\.w42\.20261027T101500Z\.dump\.tmp$/m);
    expect(log).toContain('PGDATABASE=ecms_t_dumpy');
    expect(log).toContain(`PGUSER=${process.env.DB_USER}`);
    expect(log).toContain(`PGPASSWORD=${process.env.DB_PASSWORD}`);
    expect(log).toContain('PGSSLMODE=disable');
    expect(log).toContain('PGAPPNAME=ecms-safety-dump');
    // the password is never an argument
    expect(log.split('\n').filter((l) => l.startsWith('pg_dump ')).join('\n')).not.toContain(String(process.env.DB_PASSWORD));
    expect(log).toMatch(/^pg_restore --list \S+\.dump\.tmp$/m);
    expect(readdirSync(dir)).toEqual([d.file]);
    expect(statSync(join(dir, d.file)).mode & 0o777).toBe(0o600);
    expect(statSync(dir).mode & 0o777).toBe(0o700);
    rmSync(join(dir, d.file));
  });

  it('a low disk refuses before pg_dump runs', async () => {
    setSafetyDumpForTests({ freeBytes: async () => 1024 ** 3 + 500 });
    await expect(safetyDump(T, 43, 1_000)).rejects.toMatchObject({ code: 'dump_low_disk' });
    expect(calls()).toBe('');
    expect(readdirSync(dir)).toEqual([]);
  });

  it('a failed verify, a failed pg_dump and a timeout leave nothing', async () => {
    mode('empty');
    await expect(safetyDump(T, 44, 1_000)).rejects.toMatchObject({ code: 'dump_unverified' });
    expect(readdirSync(dir)).toEqual([]);
    mode('fail');
    const e = await safetyDump(T, 45, 1_000).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(SafetyDumpError);
    expect((e as SafetyDumpError).code).toBe('dump_failed');
    expect((e as Error).message).toContain('connection to server failed');
    expect((e as Error).message).not.toContain(String(process.env.DB_PASSWORD));
    expect(readdirSync(dir)).toEqual([]);
    mode('slow');
    setSafetyDumpForTests({ timeoutMs: 300 });
    await expect(safetyDump(T, 46, 1_000)).rejects.toMatchObject({ code: 'dump_timeout' });
    expect(readdirSync(dir)).toEqual([]);
  });

  it('refuses a database name the guard refuses', async () => {
    await expect(safetyDump({ slug: 'dumpy', dbName: 'ecms_platform' }, 47, 1)).rejects.toThrow(/refusing/);
    expect(calls()).toBe('');
  });
});

const up = await createTestPlatformDb();

describe.skipIf(!up)('pruneSafetyDumps (integration)', () => {
  const outside = join(root, 'outside.dump');
  let tenantId = 0;
  afterAll(async () => {
    await dropTestPlatformDb();
  }, 60_000);

  it('deletes expired dumps and old strays inside the folder only', async () => {
    const now = new Date('2026-11-05T12:00:00Z');
    const old = (p: string, days: number) => utimesSync(p, new Date(now.getTime() - days * 86_400_000), new Date(now.getTime() - days * 86_400_000));
    const [t] = await platformDb().insert(tenants).values({ slug: 'dumpy', nameAr: 'مركز', dbName: 'ecms_t_dumpy', status: 'active' }).returning();
    tenantId = t!.id;
    const files = {
      expired: 'ecms_t_dumpy.w1.20261027T101500Z.dump',
      fresh: 'ecms_t_dumpy.w2.20261104T101500Z.dump',
      oldTmp: '.ecms_t_dumpy.w3.20261104T101500Z.dump.tmp',
      newTmp: '.ecms_t_dumpy.w4.20261105T115000Z.dump.tmp',
      orphanOld: 'ecms_t_dumpy.w5.20261020T101500Z.dump',
      orphanNew: 'ecms_t_dumpy.w6.20261104T101500Z.dump',
      notes: 'notes.txt',
    };
    mkdirSync(dir, { recursive: true });
    for (const f of Object.values(files)) writeFileSync(join(dir, f), 'x');
    old(join(dir, files.expired), 9);
    old(join(dir, files.oldTmp), 1);
    old(join(dir, files.orphanOld), 16);
    old(join(dir, files.notes), 30);
    old(join(dir, files.newTmp), 0.01);
    old(join(dir, files.orphanNew), 1);
    old(join(dir, files.fresh), 1);
    // a symlink named like an expired dump, pointing outside the folder: never followed
    writeFileSync(outside, 'keep me');
    const link = 'ecms_t_dumpy.w7.20261020T101500Z.dump';
    symlinkSync(outside, join(dir, link));
    const row = (id: number, file: string, expires: Date) => ({
      id, tenantId, kind: 'reset' as const, actor: 'admin:1', reason: 'a reason', prevStatus: 'active', state: 'done' as const, dumpFile: file, dumpBytes: 1, dumpExpiresAt: expires,
    });
    await platformDb().insert(tenantWipes).values([
      row(1, files.expired, new Date('2026-11-03T10:15:00Z')),
      row(2, files.fresh, new Date('2026-11-11T10:15:00Z')),
      row(7, link, new Date('2026-10-27T10:15:00Z')),
    ]);
    const r = await pruneSafetyDumps(now);
    expect(r).toEqual({ expired: 2, stray: 2 });
    expect(readdirSync(dir).sort()).toEqual([files.newTmp, files.fresh, files.orphanNew, link, files.notes].sort());
    expect(readFileSync(outside, 'utf8')).toBe('keep me');
    const marked = await platformDb().select({ id: tenantWipes.id, deleted: tenantWipes.dumpDeletedAt }).from(tenantWipes).orderBy(tenantWipes.id);
    expect(marked.map((m) => [m.id, m.deleted !== null])).toEqual([[1, true], [2, false], [7, true]]);
    // again: nothing more
    expect(await pruneSafetyDumps(now)).toEqual({ expired: 0, stray: 0 });
    await platformDb().delete(tenantWipes).where(eq(tenantWipes.tenantId, tenantId));
  });
});
