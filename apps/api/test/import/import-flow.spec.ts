/**
 * End-to-end import pipeline against a local tenant DB created with `scripts/dev-tenant-db.sh a3`
 * (override with ECMS_IMPORT_TEST_DB=<name>). Skipped when that database is not reachable.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import type { Response } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { eq, inArray, like } from 'drizzle-orm';
import { DEFAULT_IMPORT_OPTIONS, type ImportMapping, type ImportOptions } from '@ecms/shared';
import { pg } from '../../src/db/pg.js';
import { nextSequence } from '../../src/db/sequences.js';
import { grades, importJobs, rooms, students } from '../../src/db/tenant.schema.js';
import type { TenantDb } from '../../src/db/types.js';
import { registerHooks } from '../../src/registry/hooks.js';
import { ImportStore } from '../../src/import-export/store/import-store.js';
import { ImportStagingService } from '../../src/import-export/import-staging.service.js';
import { ImportRunnerService } from '../../src/import-export/import-runner.service.js';
import { ImportFilesService } from '../../src/import-export/import-files.service.js';
import { ExportService } from '../../src/registry/export.service.js';
import { devTenantDb, withTenant } from '../helpers/tenant-ctx.js';

const NAME = process.env['ECMS_IMPORT_TEST_DB'] ?? 'a3';
process.env['JWT_SECRET'] ??= 'test-secret-test-secret-test-secret-123';
const importDir = mkdtempSync(join(tmpdir(), 'ecms-import-'));
process.env['IMPORT_DIR'] = importDir;

async function dbReady(): Promise<boolean> {
  const c = new pg.Client({ host: 'localhost', port: 5433, user: 'ecms_app', password: 'ecms_dev_pw', database: `ecms_t_${NAME}`, connectionTimeoutMillis: 2000 });
  try {
    await c.connect();
    await c.query('select 1 from students limit 1');
    return true;
  } catch {
    return false;
  } finally {
    await c.end().catch(() => undefined);
  }
}
const ready = await dbReady();

async function xlsx(rows: unknown[][]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Sheet1');
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

const file = (buffer: Buffer, originalname = 'طلاب.xlsx') => ({ buffer, originalname, size: buffer.length });

/** Run a streamed download into an in-memory response; resolves with the body and headers. */
async function download(fn: (res: Response) => Promise<void>): Promise<{ body: Buffer; headers: Record<string, string> }> {
  const stream = new PassThrough();
  const chunks: Buffer[] = [];
  stream.on('data', (c: Buffer) => chunks.push(c));
  const headers: Record<string, string> = {};
  const res = Object.assign(stream, {
    headersSent: false,
    status: () => res,
    setHeader: (k: string, v: string) => (headers[k.toLowerCase()] = String(v)),
    removeHeader: (k: string) => delete headers[k.toLowerCase()],
  }) as unknown as Response;
  await fn(res);
  return { body: Buffer.concat(chunks), headers };
}
const opts = (o: Partial<ImportOptions>): ImportOptions => ({ ...DEFAULT_IMPORT_OPTIONS, ...o });

describe.skipIf(!ready)('import flow (tenant DB)', () => {
  let db: TenantDb;
  let pool: pg.Pool;
  const store = new ImportStore();
  const staging = new ImportStagingService(store);
  const runner = new ImportRunnerService(store);
  const files = new ImportFilesService(store, new ExportService());
  const run = Date.now().toString(36);
  const uniqPhone = (i: number) => `010${String(Date.now() + i).slice(-8)}`;

  beforeAll(() => {
    ({ db, pool } = devTenantDb(NAME));
    // A4's real student hook is not on this branch: assign codes from the sequence like it does.
    registerHooks('student', {
      async beforeCreate(values, tx) {
        const [code] = await nextSequence(tx, 'student', 1);
        return { ...values, code };
      },
    });
  });
  afterAll(async () => {
    await pool?.end();
    rmSync(importDir, { recursive: true, force: true });
  });

  it('upload → suggest → validate (1 bad phone) → commit in skip mode → error file → template re-applies', async () => {
    const phones = [0, 1, 2, 3].map(uniqPhone);
    const buffer = await xlsx([
      ['موبايل ولي الأمر', 'الصف', 'الاسم رباعي', 'النوع', 'تاريخ الميلاد', 'موبايل'],
      ['01223456789', 'تالتة ثانوي', `محمد أحمد ${run}`, 'ذكر', '25/09/2008', phones[0]],
      ['01223456780', 'الصف الأول الثانوي', `منى علي ${run}`, 'بنت', new Date(Date.UTC(2009, 0, 5)), phones[1]],
      ['01223456781', 'تالتة ثانوي', `خالد سيد ${run}`, 'ولد', 39500, '0131234567'],
      ['01223456782', 'تانية ثانوي', `سارة حسن ${run}`, 'أنثى', '٠٣/٠٣/٢٠٠٩', phones[2]],
      ['01223456783', 'Secondary 3', `يوسف عمر ${run}`, 'male', '2008-12-01', phones[3]],
    ]);

    await withTenant(db, async () => {
      const up = await staging.upload('student', file(buffer), {});
      expect(up.rowCount).toBe(5);
      expect(up.columns[2]!.samples[0]).toContain('محمد');
      const fields = Object.values(up.suggested).map((e) => e?.field);
      expect(fields).toEqual(['guardianPhone', 'gradeId', 'nameAr', 'gender', 'birthdate', 'phone']);

      const mapping: ImportMapping = up.suggested;
      const tplName = `test-${run}`;
      const v = await runner.validate(up.jobId, { mapping, options: opts({ onError: 'skip' }), saveTemplate: { name: tplName } });
      expect(v).toMatchObject({ total: 5, valid: 4, invalid: 1, toCreate: 4, toUpdate: 0 });
      expect(v.errors).toHaveLength(1);
      expect(v.errors[0]).toMatchObject({ row: 4, column: 5, field: 'phone', code: 'invalid_mobile' });
      expect(v.errors[0]!.message.ar).toContain('010/011/012/015');
      expect(v.errorFileUrl).toBe(`/api/import/${up.jobId}/errors.xlsx`);

      const c = await runner.commit(up.jobId, { mapping, options: opts({ onError: 'skip' }) });
      expect(c).toMatchObject({ created: 4, updated: 0, skipped: 0, failed: 1 });
      expect(c.importJobId).toBeGreaterThan(0);

      const created = await db.select().from(students).where(like(students.nameAr, `%${run}%`));
      expect(created).toHaveLength(4);
      expect(created.every((s) => /^ST\d{5}$/.test(s.code))).toBe(true);
      const mohamed = created.find((s) => s.nameAr.startsWith('محمد'))!;
      // the file says «تالتة ثانوي», the short name seeded before tenant migration 0003: it still finds the grade
      const [s3] = await db.select({ id: grades.id }).from(grades).where(inArray(grades.shortAr, ['الثالث الثانوي', 'تالتة ثانوي'])); // either, as migration 0003 left it
      expect(mohamed).toMatchObject({ gradeId: s3!.id, gender: 'male', birthdate: '2008-09-25', phone: `+2${phones[0]}`, guardianPhone: '+201223456789' });
      expect(created.find((s) => s.nameAr.startsWith('منى'))).toMatchObject({ gender: 'female', birthdate: '2009-01-05' });
      expect(created.find((s) => s.nameAr.startsWith('يوسف'))).toMatchObject({ gradeId: s3!.id, birthdate: '2008-12-01' });

      const [job] = await db.select().from(importJobs).where(eq(importJobs.id, c.importJobId!));
      expect(job).toMatchObject({ model: 'student', fileName: 'طلاب.xlsx', rows: 5, created: 4, failed: 1, status: 'partial' });

      // error file: «سبب الخطأ» + original columns, only the failing row
      const errFile = await download((res) => files.errorFile(up.jobId, 'ar', res));
      expect(errFile.headers['content-disposition']).toContain('attachment');
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(errFile.body as unknown as ArrayBuffer);
      const ws = wb.worksheets[0]!;
      expect(ws.getRow(1).getCell(1).value).toBe('سبب الخطأ');
      expect(ws.rowCount).toBe(2);
      expect(String(ws.getRow(2).getCell(1).value)).toContain('موبايل');
      expect(ws.views[0]?.rightToLeft).toBe(true);

      // committing twice is refused
      await expect(runner.commit(up.jobId, { mapping, options: opts({ onError: 'skip' }) })).rejects.toMatchObject({ status: 409 });

      // the saved template re-applies to the same headers in another order
      const again = await staging.upload('student', file(await xlsx([
        ['موبايل', 'الاسم رباعي', 'تاريخ الميلاد', 'النوع', 'الصف', 'موبايل ولي الأمر'],
        [uniqPhone(9), `تجربة ${run}`, '01/01/2010', 'ذكر', 'تالتة ثانوي', '01223456789'],
      ])), {});
      expect(again.matchedTemplateId).toBeGreaterThan(0);
      expect(again.templates.map((t) => t.name)).toContain(tplName);
      expect(again.suggested[0]).toMatchObject({ field: 'phone' });
      expect(again.suggested[1]).toMatchObject({ field: 'nameAr' });
    });
  });

  it('updates existing records by upsert key (batched UPDATE) and flags duplicates inside the file', async () => {
    const phone = uniqPhone(20);
    await withTenant(db, async () => {
      const first = await staging.upload('student', file(await xlsx([['الاسم', 'موبايل'], [`قديم ${run}`, phone]])), {});
      await runner.commit(first.jobId, { mapping: first.suggested, options: opts({}) });

      const second = await staging.upload('student', file(await xlsx([
        ['الاسم', 'موبايل', 'المدرسة'],
        [`جديد ${run}`, phone, 'مدرسة النصر'],
        [`مكرر ${run}`, phone, ''],
      ])), {});
      const options = opts({ upsertKey: 'phone', onExisting: 'update', onError: 'abort' });
      const v = await runner.validate(second.jobId, { mapping: second.suggested, options });
      expect(v).toMatchObject({ total: 2, invalid: 1, toUpdate: 1 });
      expect(v.errors[0]).toMatchObject({ row: 3, code: 'duplicate_in_file' });

      // abort mode: nothing is written while there are errors
      const blocked = await runner.commit(second.jobId, { mapping: second.suggested, options });
      expect(blocked).toMatchObject({ created: 0, updated: 0, failed: 1 });
      const [unchanged] = await db.select().from(students).where(eq(students.phone, `+2${phone}`));
      expect(unchanged!.nameAr).toBe(`قديم ${run}`);

      const third = await staging.upload('student', file(await xlsx([['الاسم', 'موبايل', 'المدرسة'], [`جديد ${run}`, phone, 'مدرسة النصر']])), {});
      const ok = await runner.commit(third.jobId, { mapping: third.suggested, options });
      expect(ok).toMatchObject({ created: 0, updated: 1, failed: 0 });
      const [updated] = await db.select().from(students).where(eq(students.phone, `+2${phone}`));
      expect(updated).toMatchObject({ nameAr: `جديد ${run}`, schoolName: 'مدرسة النصر', code: unchanged!.code });
    });
  });

  it('bulk-inserts models without hooks and reports unknown relations / required fields', async () => {
    await withTenant(db, async () => {
      const up = await staging.upload('room', file(await xlsx([['القاعة', 'السعة'], [`قاعة 1 ${run}`, '٣٠'], [`قاعة 2 ${run}`, 25], ['', 10]]), 'rooms.xlsx'), {});
      const res = await runner.commit(up.jobId, { mapping: up.suggested, options: opts({ onError: 'skip' }) });
      expect(res).toMatchObject({ created: 2, failed: 1 });
      expect(res.errors[0]).toMatchObject({ row: 4, code: 'required', field: 'name' });
      const made = await db.select().from(rooms).where(inArray(rooms.name, [`قاعة 1 ${run}`, `قاعة 2 ${run}`]));
      expect(made.map((r) => r.capacity).sort()).toEqual([25, 30]);

      const bad = await staging.upload('student', file(await xlsx([['الاسم', 'الصف', 'موبايل'], [`س ${run}`, 'سنة سابعة', uniqPhone(40)]])), {});
      const v = await runner.validate(bad.jobId, { mapping: bad.suggested, options: opts({}) });
      expect(v.errors[0]).toMatchObject({ code: 'relation_not_found', field: 'gradeId', column: 1 });
    });
  });

  it('isolates rows that fail at write time (DB unique violation) and still creates the rest', async () => {
    const nid = `3080501` + `01` + String(Math.floor(Math.random() * 1e5)).padStart(5, '0');
    await withTenant(db, async () => {
      const first = await staging.upload('student', file(await xlsx([['الاسم', 'الرقم القومي', 'موبايل'], [`أصلي ${run}`, nid, uniqPhone(50)]])), {});
      expect(await runner.commit(first.jobId, { mapping: first.suggested, options: opts({}) })).toMatchObject({ created: 1 });
      const [orig] = await db.select().from(students).where(eq(students.nationalId, nid));
      // national ID fills birthdate / gender / governorate when the file does not have them
      expect(orig).toMatchObject({ birthdate: '2008-05-01', governorate: 'cairo' });

      const second = await staging.upload('student', file(await xlsx([
        ['الاسم', 'الرقم القومي', 'موبايل'],
        [`سليم ${run}`, '', uniqPhone(51)],
        [`مكرر قومي ${run}`, nid, uniqPhone(52)],
        [`سليم 2 ${run}`, '', uniqPhone(53)],
      ])), {});
      const res = await runner.commit(second.jobId, { mapping: second.suggested, options: opts({ onError: 'skip' }) });
      expect(res).toMatchObject({ created: 2, failed: 1 });
      expect(res.errors[0]).toMatchObject({ row: 3, code: 'unique_violation' });
      const made = await db.select({ code: students.code }).from(students).where(like(students.nameAr, `سليم%${run}`));
      expect(made).toHaveLength(2);
    });
  });

  it('a downloaded template maps itself back on upload', async () => {
    await withTenant(db, async () => {
      const t = await files.template('student', 'ar');
      const up = await staging.upload('student', file(t.buffer, 'template.xlsx'), {});
      expect(up.sheet).toBe('الطلاب');
      expect(up.rowCount).toBe(1);
      const entries = Object.values(up.suggested);
      expect(entries.every((e) => e !== null && e.confidence === 1)).toBe(true);
      expect(entries.map((e) => e!.field)).toContain('enrollGroup');
    });
  });

  it('builds a blank template with Arabic headers, dropdown lists and instructions', async () => {
    await withTenant(db, async () => {
      const t = await files.template('student', 'ar');
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(t.buffer as unknown as ArrayBuffer);
      const [main, help, lists] = wb.worksheets;
      expect(main!.views[0]?.rightToLeft).toBe(true);
      const headers = (main!.getRow(1).values as unknown[]).slice(1);
      expect(headers).toContain('اسم الطالب *');
      expect(headers).not.toContain('كود الطالب');
      expect(help!.name).toBe('تعليمات');
      expect(lists!.state).toBe('hidden');
      const gradeCol = headers.indexOf('الصف الدراسي') + 1;
      expect(main!.getRow(3).getCell(gradeCol).dataValidation?.type).toBe('list');
      const genderCol = headers.indexOf('النوع') + 1;
      expect(String(main!.getRow(50).getCell(genderCol).dataValidation?.formulae?.[0])).toMatch(/^lists!\$[A-Z]+\$1:/);
      expect(t.fileName).toContain('الطلاب');
    });
  });
});
