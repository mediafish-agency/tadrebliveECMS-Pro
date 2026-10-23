/**
 * Phase 10 B2 (the lead's hunk in platform/limits/tenant-limits.service.ts) — the console's «الحدود» shows what the
 * resolver enforces: the plan in force (a pending paid plan from its first day) and the storage packs in force, source
 * `addon` with `base` and `addon` beside the value; without packs the answer is Phase 9's (test/platform/limits.int).
 */
import { createTestPlatformDb, dropTestPlatformDb } from '../platform/platform-test-db.js';
import { afterAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { LIMIT_DEFAULTS } from '@ecms/shared';
import { runWithContext, type ReqCtx } from '../../src/core/tenancy/tenant-context.js';
import { platformDb } from '../../src/db/platform-db.js';
import { TenantLimitsService } from '../../src/platform/limits/tenant-limits.service.js';

const up = await createTestPlatformDb();
afterAll(async () => {
  if (up) await dropTestPlatformDb();
}, 60_000);

const GiB = 1024 ** 3;
const one = async <T>(q: ReturnType<typeof sql>): Promise<T> => (await platformDb().execute(q)).rows[0] as T;
const asConsole = <T>(fn: () => Promise<T>): Promise<T> => {
  const c: ReqCtx = {
    kind: 'platform', tenant: null, db: null, platformDb: platformDb(), lang: 'ar', host: 'admin.ecms.localhost',
    user: { id: 1, name: 'owner', kind: 'platform', isOwner: true, roles: ['owner'], perms: new Set(['*']), teacherId: null, tokenVersion: 0 },
  };
  return runWithContext(c, fn);
};

describe.skipIf(!up)('the console\'s «الحدود» with packs and the pending plan', () => {
  it('effective = the resolver\'s answer: packs as source addon (the override as the base), the pending plan from its day', async () => {
    const svc = new TenantLimitsService({ resolve: async () => ({ value: 0, source: 'default' }), all: async () => ({}) as never, bump: () => undefined });
    const { id: tid } = await one<{ id: number }>(sql`insert into tenants (slug, name_ar, status, db_name) values ('cpk', 'مركز', 'active', 'ecms_t_cpk') returning id`);
    const plan = async (code: string) => Number((await one<{ id: number }>(sql`select id from plans where code = ${code}`)).id);
    const sub = await one<{ id: number }>(sql`insert into subscriptions (tenant_id, plan_id, billing_mode, state) values (${tid}, ${await plan('learning')}, 'invoice', 'active') returning id`);
    const pack = Number((await one<{ id: number }>(sql`select id from addons where code = 'learning_storage_5gb'`)).id);
    expect((await asConsole(() => svc.get(tid))).effective.learningStorageBytes).toEqual({ value: 5 * GiB, source: 'plan' });
    await platformDb().execute(sql`insert into subscription_addons (subscription_id, tenant_id, addon_id, quantity) values (${sub.id}, ${tid}, ${pack}, 3)`);
    expect((await asConsole(() => svc.get(tid))).effective.learningStorageBytes).toEqual({ value: 20 * GiB, source: 'addon', base: { value: 5 * GiB, source: 'plan' }, addon: 15 * GiB });
    const put = await asConsole(() => svc.put(tid, { values: { learningStorageBytes: 8 * GiB }, reason: 'مساحة أكبر للمركز' }));
    expect(put.effective.learningStorageBytes).toEqual({ value: 23 * GiB, source: 'addon', base: { value: 8 * GiB, source: 'center' }, addon: 15 * GiB });
    expect(put.effective.siteMediaBytes).toEqual({ value: LIMIT_DEFAULTS.siteMediaBytes, source: 'default' });
    // a paid Basic period that started two days ago (the tick not run yet): the Basic plan's values, no pack
    await platformDb().execute(sql`update subscriptions set pending_plan_id = ${await plan('standard')}, pending_from = current_date - 2 where id = ${sub.id}`);
    await platformDb().execute(sql`update subscription_addons set pending_quantity = 0 where subscription_id = ${sub.id}`);
    expect((await asConsole(() => svc.get(tid))).effective.learningStorageBytes).toEqual({ value: 8 * GiB, source: 'center' });
  });
});
