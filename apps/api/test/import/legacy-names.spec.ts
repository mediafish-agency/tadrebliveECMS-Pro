/**
 * Import many2one lookups still find seeded grades and plans by the colloquial names the seed wrote before tenant
 * migration 0003 («تالتة ثانوي», «روضة تانية», «الكورس كامل»): customers re-import files written with those names.
 * A value that matches a record itself wins (a center that kept or re-created the old name). Runs in a transaction
 * that is rolled back, on the local DB `scripts/dev-tenant-db.sh a3` (override with ECMS_IMPORT_TEST_DB=<name>).
 */
import { afterAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { grades, paymentPlans } from '../../src/db/tenant.schema.js';
import type { TenantConn } from '../../src/db/types.js';
import { resolveRelation } from '../../src/import-export/pipeline/lookups.js';
import { bindingFor } from '../../src/registry/model-registry.js';
import { devTenantDb } from '../helpers/tenant-ctx.js';

const { db, pool } = devTenantDb(process.env['ECMS_IMPORT_TEST_DB'] ?? 'a3');
const dbUp = await pool.query('select 1 from grades limit 1').then(() => true, () => false);
afterAll(() => pool.end());

/** Run `fn` in a transaction that is always rolled back. */
async function rolledBack(fn: (tx: TenantConn) => Promise<void>): Promise<void> {
  const ROLLBACK = new Error('rollback');
  await db.transaction(async (tx) => {
    await fn(tx);
    throw ROLLBACK;
  }).catch((e: unknown) => {
    if (e !== ROLLBACK) throw e;
  });
}

describe.skipIf(!dbUp)('import lookups: names seeded before the formal-Arabic rename', () => {
  it('resolve to the renamed grade / plan, and a record holding the value itself wins', async () => {
    await rolledBack(async (tx) => {
      // only this test's rows are lookup candidates (archived targets are ignored)
      await tx.execute(sql`update grades set active = false`);
      await tx.execute(sql`update payment_plans set active = false`);
      const [s3] = await tx.insert(grades).values({ stage: 'secondary', level: 3, nameAr: 'الصف الثالث الثانوي', shortAr: 'الثالث الثانوي', nameEn: 'Secondary 3', sequence: 33 }).returning({ id: grades.id });
      const [kg2] = await tx.insert(grades).values({ stage: 'kg', level: 2, nameAr: 'رياض الأطفال - المستوى الثاني', shortAr: 'KG2', nameEn: 'KG 2', sequence: 2 }).returning({ id: grades.id });
      // a center that kept the old short name (it edited the row, so 0003 left it)
      const [s2] = await tx.insert(grades).values({ stage: 'secondary', level: 2, nameAr: 'الصف الثاني الثانوي', shortAr: 'تانية ثانوي', nameEn: 'Secondary 2', sequence: 32 }).returning({ id: grades.id });
      const [full] = await tx.insert(paymentPlans).values({ nameAr: 'الدورة كاملة', nameEn: 'Full course', type: 'full_course', amount: 2500 }).returning({ id: paymentPlans.id });

      const g = await resolveRelation(tx, bindingFor('grade'), ['nameAr', 'shortAr', 'nameEn'],
        ['تالتة ثانوي', 'تالته ثانوى', 'روضة تانية', 'تانية ثانوي', 'الثالث الثانوي', 'سابعة ابتدائي']);
      expect(g.get('تالتة ثانوي')).toEqual({ id: s3!.id });
      expect(g.get('تالته ثانوى')).toEqual({ id: s3!.id }); // spelling variants fold like any lookup
      expect(g.get('روضة تانية')).toEqual({ id: kg2!.id });
      expect(g.get('تانية ثانوي')).toEqual({ id: s2!.id });
      expect(g.get('الثالث الثانوي')).toEqual({ id: s3!.id });
      expect(g.get('سابعة ابتدائي')).toEqual({ error: 'not_found' });

      const p = await resolveRelation(tx, bindingFor('payment-plan'), ['nameAr', 'nameEn'], ['الكورس كامل', 'الدورة كاملة']);
      expect(p.get('الكورس كامل')).toEqual({ id: full!.id });
      expect(p.get('الدورة كاملة')).toEqual({ id: full!.id });
    });
  });
});
