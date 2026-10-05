/**
 * An import never floods the bell: students imported into a small group (it fills up, the rest go on the waitlist)
 * produce no seat notifications at all, and the runner gets exactly ONE `import.done` with the totals. A failed run
 * (nothing written) gets one `import.failed`. Against the domain test DB.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { sql } from 'drizzle-orm';
import { DEFAULT_IMPORT_OPTIONS, type ImportMapping } from '@ecms/shared';
import { ImportRunnerService } from '../../src/import-export/import-runner.service.js';
import { ImportStagingService } from '../../src/import-export/import-staging.service.js';
import { ImportStore } from '../../src/import-export/store/import-store.js';
import { withTenant } from '../helpers/tenant-ctx.js';
import { basics, createGroup, type Basics } from '../domain/sessions/fixtures.js';
import { RUN, mkTeacher, mkUser, openNotifDb, keepActive, type TestUser } from './fixtures.js';

const importDir = mkdtempSync(join(tmpdir(), 'ecms-notif-import-'));
process.env['IMPORT_DIR'] = importDir;

const { db, end, up } = await openNotifDb();

async function xlsx(rows: unknown[][]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Sheet1');
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

describe.skipIf(!up)('import notifications', () => {
  let b: Basics;
  let runner: TestUser;
  let watcher: TestUser;
  const store = new ImportStore();
  const staging = new ImportStagingService(store);
  const imports = new ImportRunnerService(store);

  beforeAll(async () => {
    b = await basics(db);
    runner = await mkUser(db, ['admin']);
    watcher = await mkUser(db, ['secretary']); // would get every seat notification of the group
  });
  afterAll(async () => {
    await end();
    rmSync(importDir, { recursive: true, force: true });
  });

  keepActive(db, () => [runner, watcher]);
  const run = <T>(fn: () => Promise<T>) => withTenant(db, fn, runner.actor);

  it('no seat spam, exactly one import.done for the runner', async () => {
    const groupId = await createGroup(db, b, { capacity: 2, teacherId: await mkTeacher(db) });
    const code = ((await db.execute(sql`select code from groups where id = ${groupId}`)).rows[0] as { code: string }).code;
    const file = await xlsx([['الاسم', 'المجموعة'], ...[1, 2, 3, 4].map((i) => [`مستورد ${RUN} ${i}`, code])]);
    const r = await run(async () => {
      const upload = await staging.upload('student', { buffer: file, originalname: 'طلاب.xlsx', size: file.length }, {});
      const mapping: ImportMapping = upload.suggested;
      expect(Object.values(mapping).map((m) => m?.field)).toEqual(['nameAr', 'enrollGroup']);
      return imports.commit(upload.jobId, { mapping, options: { ...DEFAULT_IMPORT_OPTIONS, onError: 'skip' } });
    });
    expect(r).toMatchObject({ created: 4, failed: 0 });
    // the group really filled up and has a waitlist…
    const states = (await db.execute(sql`select state, count(*)::int as n from enrollments where group_id = ${groupId} group by state order by state`)).rows;
    expect(states).toEqual([{ state: 'active', n: 2 }, { state: 'waitlist', n: 2 }]);
    // …yet nobody heard about seats
    const seats = await db.execute(sql`select count(*)::int as n from notifications where dedupe_key like ${`seats:${groupId}:%`}`);
    expect((seats.rows[0] as { n: number }).n).toBe(0);
    const watcherGot = await db.execute(sql`
      select count(*)::int as n from notification_receipts x join notifications n on n.id = x.notification_id
      where x.user_id = ${watcher.id} and n.kind like 'group.%' and n.ref ->> 'groupId' = ${String(groupId)}`);
    expect((watcherGot.rows[0] as { n: number }).n).toBe(0);
    // one summary for the runner
    const done = await db.execute(sql`
      select n.kind, n.params, n.link from notification_receipts x join notifications n on n.id = x.notification_id
      where x.user_id = ${runner.id} and n.kind like 'import.%'`);
    expect(done.rows).toEqual([{
      kind: 'import.done', link: '/m/student',
      params: expect.objectContaining({ model: 'student', fileName: 'طلاب.xlsx', created: 4, updated: 0, failed: 0, importJobId: r.importJobId, modelLabel: { ar: 'الطلاب', en: 'Students' } }),
    }]);
  });

  it('a run that writes nothing (abort mode with errors) → one import.failed', async () => {
    const file = await xlsx([['الاسم', 'موبايل'], [`فاشل ${RUN}`, '0131234567']]);
    const r = await run(async () => {
      const upload = await staging.upload('student', { buffer: file, originalname: 'خطأ.xlsx', size: file.length }, {});
      return imports.commit(upload.jobId, { mapping: upload.suggested, options: { ...DEFAULT_IMPORT_OPTIONS, onError: 'abort' } });
    });
    expect(r).toMatchObject({ created: 0, failed: 1 });
    const got = await db.execute(sql`
      select n.kind, n.params ->> 'fileName' as file from notification_receipts x join notifications n on n.id = x.notification_id
      where x.user_id = ${runner.id} and n.kind = 'import.failed'`);
    expect(got.rows).toEqual([{ kind: 'import.failed', file: 'خطأ.xlsx' }]);
  });
});
