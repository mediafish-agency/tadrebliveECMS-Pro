/**
 * Review finding #35: student imports reserve their codes with ONE nextSequence(…, n) per 500-row chunk and
 * write each chunk with ONE multi-row INSERT; in abort mode the `sequences` row is not locked for the whole
 * import (the front desk can still add students while it runs), and a rolled-back import gives its codes back.
 *
 * Runs against a dedicated local tenant DB (`COMPOSE_PROJECT_NAME=int bash scripts/dev-tenant-db.sh ops`,
 * override with ECMS_OPS_IMPORT_DB=<name>) so no other test draws codes meanwhile; skipped when it is missing.
 */
import '../core/test-env.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { drizzle } from 'drizzle-orm/node-postgres';
import { like, sql } from 'drizzle-orm';
import { DEFAULT_IMPORT_OPTIONS, type ImportOptions } from '@ecms/shared';
import { pg } from '../../src/db/pg.js';
import * as tenantSchema from '../../src/db/tenant.schema.js';
import { students } from '../../src/db/tenant.schema.js';
import type { TenantDb } from '../../src/db/types.js';
import { getHooks, registerHooks } from '../../src/registry/hooks.js';
import { registerDomainHooks } from '../../src/modules/groups/domain-hooks.js';
import { ImportStore } from '../../src/import-export/store/import-store.js';
import { ImportStagingService } from '../../src/import-export/import-staging.service.js';
import { ImportRunnerService } from '../../src/import-export/import-runner.service.js';
import { withTenant } from '../helpers/tenant-ctx.js';

const NAME = process.env['ECMS_OPS_IMPORT_DB'] ?? 'ops';
const importDir = mkdtempSync(join(tmpdir(), 'ecms-import-batch-'));
process.env['IMPORT_DIR'] = importDir;
const CONN = { host: 'localhost', port: 5433, user: 'ecms_app', password: 'ecms_dev_pw', database: `ecms_t_${NAME}` };

async function dbReady(): Promise<boolean> {
  const c = new pg.Client({ ...CONN, connectionTimeoutMillis: 2000 });
  c.on('error', () => undefined);
  try {
    await c.connect();
    await c.query('select 1 from students limit 1');
    await c.query(`select 1 from sequences where code = 'student'`);
    return true;
  } catch {
    return false;
  } finally {
    await c.end().catch(() => undefined);
  }
}
const ready = await dbReady();

const opts = (o: Partial<ImportOptions>): ImportOptions => ({ ...DEFAULT_IMPORT_OPTIONS, ...o });
const run = Date.now().toString(36);
const phone = (i: number) => `010${String(10_000_000 + ((Date.now() + i * 7919) % 89_999_999)).slice(-8)}`;
/** a valid national ID (born 2008-05-01, Cairo) with a random serial */
const randomNid = () => `308050101${String(10_000 + Math.floor(Math.random() * 89_999))}`;

async function xlsx(rows: unknown[][]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Sheet1');
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}
const file = (buffer: Buffer) => ({ buffer, originalname: 'طلاب.xlsx', size: buffer.length });

/** "Front desk": can another connection take the student counter row right now (1 s lock timeout)? */
async function counterFree(): Promise<boolean> {
  const c = new pg.Client(CONN);
  c.on('error', () => undefined);
  await c.connect();
  try {
    await c.query('begin');
    await c.query(`set local lock_timeout = '1s'`);
    await c.query(`update sequences set next_value = next_value where code = 'student'`);
    return true;
  } catch {
    return false;
  } finally {
    await c.query('rollback').catch(() => undefined);
    await c.end().catch(() => undefined);
  }
}

describe.skipIf(!ready)('student import batching and code reservation (#35)', () => {
  /** statements run by the import (every connection of this pool records them) */
  const statements: string[] = [];
  const pool = new pg.Pool({ ...CONN, max: 3 });
  pool.on('connect', (client) => {
    const query = client.query.bind(client) as (...a: unknown[]) => unknown;
    (client as unknown as { query: (...a: unknown[]) => unknown }).query = (...args: unknown[]) => {
      const q = args[0] as string | { text?: string };
      statements.push(typeof q === 'string' ? q : (q?.text ?? ''));
      return query(...args);
    };
  });
  const db = drizzle({ client: pool, schema: tenantSchema, casing: 'snake_case' }) as unknown as TenantDb;
  const store = new ImportStore();
  const staging = new ImportStagingService(store);
  const runner = new ImportRunnerService(store);

  const nextValue = async () => Number((await pool.query(`select next_value from sequences where code = 'student'`)).rows[0].next_value);
  const codesOf = async (tag: string) =>
    (await db.select({ code: students.code }).from(students).where(like(students.nameAr, `%${tag}%`))).map((r) => Number(r.code.slice(2))).sort((a, b) => a - b);

  beforeAll(() => registerDomainHooks());
  afterAll(async () => {
    await pool.query(`delete from students where name_ar like $1`, [`%${run}%`]).catch(() => undefined);
    await pool.end();
    rmSync(importDir, { recursive: true, force: true });
  });

  it('1 200 new students (abort mode): one reservation and one INSERT per chunk, consecutive codes', async () => {
    const tag = `دفعة ${run}`;
    const rows = Array.from({ length: 1_200 }, (_, i) => [`${tag} ${i}`, phone(i)]);
    await withTenant(db, async () => {
      const up = await staging.upload('student', file(await xlsx([['الاسم', 'موبايل'], ...rows])), {});
      const before = await nextValue();
      statements.length = 0;
      const res = await runner.commit(up.jobId, { mapping: up.suggested, options: opts({}) });
      expect(res).toMatchObject({ created: 1_200, failed: 0 });
      expect(statements.filter((s) => /^insert into "students"/i.test(s))).toHaveLength(3);
      expect(statements.filter((s) => /update sequences/i.test(s))).toHaveLength(3);
      const codes = await codesOf(tag);
      expect(codes).toHaveLength(1_200);
      expect(codes[0]).toBe(before);
      expect(codes.at(-1)).toBe(before + 1_199);
      expect(await nextValue()).toBe(before + 1_200);
    });
  });

  it('while an abort-mode import is inside its transaction, the counter row is free for the front desk', async () => {
    const tag = `مكتب ${run}`;
    const original = getHooks('student').afterImportRow;
    const probes: boolean[] = [];
    let calls = 0;
    registerHooks('student', {
      async afterImportRow(row, virtuals, tx) {
        if (++calls === 501) probes.push(await counterFree()); // first row of chunk 2: chunk 1 is written, codes drawn
        await original?.(row, virtuals, tx);
      },
    });
    try {
      await withTenant(db, async () => {
        const rows = Array.from({ length: 700 }, (_, i) => [`${tag} ${i}`, phone(5_000 + i)]);
        const up = await staging.upload('student', file(await xlsx([['الاسم', 'موبايل'], ...rows])), {});
        expect(await runner.commit(up.jobId, { mapping: up.suggested, options: opts({}) })).toMatchObject({ created: 700 });
      });
    } finally {
      registerHooks('student', { afterImportRow: original });
    }
    expect(probes).toEqual([true]);
  });

  it('an abort-mode import that fails at write time rolls back and gives its codes back', async () => {
    const tag = `مرفوض ${run}`;
    const rows: unknown[][] = Array.from({ length: 600 }, (_, i) => [`${tag} ${i}`, phone(10_000 + i), '']);
    const nid = randomNid();
    rows[9]![2] = nid;
    rows[549]![2] = nid; // passes validation (no upsert key), fails on the unique national-ID index in chunk 2
    await withTenant(db, async () => {
      const up = await staging.upload('student', file(await xlsx([['الاسم', 'موبايل', 'الرقم القومي'], ...rows])), {});
      const before = await nextValue();
      const res = await runner.commit(up.jobId, { mapping: up.suggested, options: opts({}) });
      expect(res).toMatchObject({ created: 0, updated: 0, failed: 1 });
      expect(res.errors[0]).toMatchObject({ row: 551, code: 'unique_violation' });
      expect(await codesOf(tag)).toEqual([]);
      expect(await nextValue()).toBe(before);
    });
  });

  it('skip mode: the failing row is reported, the others are written with gapless codes', async () => {
    const tag = `تخطي ${run}`;
    const rows: unknown[][] = Array.from({ length: 600 }, (_, i) => [`${tag} ${i}`, phone(20_000 + i), '']);
    const nid = randomNid();
    rows[100]![2] = nid;
    rows[520]![2] = nid;
    await withTenant(db, async () => {
      const up = await staging.upload('student', file(await xlsx([['الاسم', 'موبايل', 'الرقم القومي'], ...rows])), {});
      const before = await nextValue();
      const res = await runner.commit(up.jobId, { mapping: up.suggested, options: opts({ onError: 'skip' }) });
      expect(res).toMatchObject({ created: 599, failed: 1 });
      expect(res.errors[0]).toMatchObject({ row: 522, code: 'unique_violation' });
      const codes = await codesOf(tag);
      expect(codes).toHaveLength(599);
      expect(codes[0]).toBe(before);
      expect(codes.at(-1)).toBe(before + 598);
      expect(await nextValue()).toBe(before + 599);
      expect(Number((await db.execute(sql`select count(*)::int as n from students where national_id = ${nid}`)).rows[0]!['n'])).toBe(1);
    });
  });
});
