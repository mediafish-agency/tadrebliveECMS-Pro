/**
 * L-A1 — the limits resolver (core/limits; docs/PHASE9-LMS-PLAN.md §2.4, D11, F10) on a real platform database:
 * tenants.limits[k] ?? the active plan's plans.limits[k] ?? LIMIT_DEFAULTS[k], each with its source; whitelisted keys
 * with positive integers only (anything else ignored on read); cached per center until bump() (or the TTL); the
 * TenantRecord in hand wins for the tenant part (the request's own record); and the site-media quota now goes through it
 * (a plan's value applies, the center's own override still wins — the center-site media spec keeps its behaviour).
 */
import { openLearningWorld, platformDb, sql } from './access-world.js';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { LIMIT_DEFAULTS, LIMIT_KEYS } from '@ecms/shared';
import { quotaLimits } from '../../src/cms/center/media.service.js';
import { bumpTenantLimits, resolveTenantLimit, resolveTenantLimits } from '../../src/core/limits/limits.js';
import { LimitsService } from '../../src/core/limits/limits.service.js';
import { als, type ReqCtx } from '../../src/core/tenancy/tenant-context.js';
import type { TenantRecord } from '../../src/db/types.js';

const w = await openLearningWorld();
afterAll(async () => {
  if (w.up) await w.end();
}, 120_000);

let tid = 0;
let plan = 0;
beforeEach(async () => {
  if (!w.up) return;
  tid = w.c2.tenant.id;
  await platformDb().execute(sql`delete from subscriptions where tenant_id = ${tid}`);
  await platformDb().execute(sql`update tenants set limits = '{}'::jsonb where id = ${tid}`);
  if (!plan) plan = ((await platformDb().execute(sql`insert into plans (code, name, limits) values ('lwlimits', '{"ar":"باقة","en":"Plan"}'::jsonb, '{}'::jsonb) returning id`)).rows[0] as { id: number }).id;
  await platformDb().execute(sql`update plans set limits = '{}'::jsonb where id = ${plan}`);
  bumpTenantLimits(tid);
});

const subscribe = () => platformDb().execute(sql`insert into subscriptions (tenant_id, plan_id, billing_mode, state) values (${tid}, ${plan}, 'free', 'active')`);
const setPlan = (limits: unknown) => platformDb().execute(sql`update plans set limits = ${JSON.stringify(limits)}::jsonb where id = ${plan}`);
const setCenter = (limits: unknown) => platformDb().execute(sql`update tenants set limits = ${JSON.stringify(limits)}::jsonb where id = ${tid}`);

describe.skipIf(!w.up)('LIMITS_RESOLVER', () => {
  it('no subscription, no override: every key is its default', async () => {
    const all = await resolveTenantLimits(tid);
    expect(Object.keys(all).sort()).toEqual([...LIMIT_KEYS].sort());
    for (const k of LIMIT_KEYS) expect(all[k]).toEqual({ value: LIMIT_DEFAULTS[k], source: 'default' });
    // an unknown center: the defaults too
    expect(await resolveTenantLimit(999_999, 'learningStorageBytes')).toEqual({ value: LIMIT_DEFAULTS.learningStorageBytes, source: 'default' });
  });

  it('the active plan\'s value, then the center\'s own override; invalid stored values are ignored', async () => {
    await subscribe();
    await setPlan({ learningStorageBytes: 10 * 1024 ** 3, siteMediaCount: 500, learningMaxVideoMinutes: -5, learningTranscodeMinutes: 1.5, learningBandwidthBytes: '7', bogus: 1 });
    bumpTenantLimits(tid);
    const p = await resolveTenantLimits(tid);
    expect(p.learningStorageBytes).toEqual({ value: 10 * 1024 ** 3, source: 'plan' });
    expect(p.siteMediaCount).toEqual({ value: 500, source: 'plan' });
    expect(p.learningMaxVideoMinutes).toEqual({ value: LIMIT_DEFAULTS.learningMaxVideoMinutes, source: 'default' });
    expect(p.learningTranscodeMinutes).toEqual({ value: LIMIT_DEFAULTS.learningTranscodeMinutes, source: 'default' });
    expect(p.learningBandwidthBytes).toEqual({ value: LIMIT_DEFAULTS.learningBandwidthBytes, source: 'default' });
    await setCenter({ learningStorageBytes: 3 * 1024 ** 3, siteMediaCount: 0 });
    bumpTenantLimits(tid);
    expect(await resolveTenantLimit(tid, 'learningStorageBytes')).toEqual({ value: 3 * 1024 ** 3, source: 'center' });
    // 0 is not a positive integer: the plan's value applies
    expect(await resolveTenantLimit(tid, 'siteMediaCount')).toEqual({ value: 500, source: 'plan' });
  });

  it('cached per center until bump(): the console\'s write is seen at once after bump (the service also drops the tenant record)', async () => {
    await subscribe();
    await setPlan({ learningStorageBytes: 1111 });
    bumpTenantLimits(tid);
    expect((await resolveTenantLimit(tid, 'learningStorageBytes')).value).toBe(1111);
    await setPlan({ learningStorageBytes: 2222 });
    expect((await resolveTenantLimit(tid, 'learningStorageBytes')).value).toBe(1111);
    const invalidated: number[] = [];
    const svc = new LimitsService({ invalidateTenant: (id: number) => invalidated.push(id) } as never);
    svc.bump(tid);
    expect(invalidated).toEqual([tid]);
    expect(await svc.resolve(tid, 'learningStorageBytes')).toEqual({ value: 2222, source: 'plan' });
    expect((await svc.all(tid)).learningStorageBytes.value).toBe(2222);
  });

  it('the tenant part prefers the record in hand — and the request\'s own record — over the stored row', async () => {
    await setCenter({ siteMediaBytes: 1000 });
    bumpTenantLimits(tid);
    const record = { id: tid, limits: { siteMediaBytes: 2000 } } as unknown as TenantRecord;
    expect(await resolveTenantLimit(tid, 'siteMediaBytes', record)).toEqual({ value: 2000, source: 'center' });
    expect(await resolveTenantLimit(tid, 'siteMediaBytes')).toEqual({ value: 1000, source: 'center' });
    const c: ReqCtx = { kind: 'tenant', tenant: record, db: w.c2.db, platformDb: platformDb(), lang: 'ar', host: w.c2.host };
    expect(await als.run(c, () => resolveTenantLimit(tid, 'siteMediaBytes'))).toEqual({ value: 2000, source: 'center' });
    // another center's request never lends its record
    expect(await als.run(c, () => resolveTenantLimit(w.c1.tenant.id, 'siteMediaBytes'))).toEqual({ value: LIMIT_DEFAULTS.siteMediaBytes, source: 'default' });
  });

  it('the site-media quota goes through the resolver: the defaults as before, a plan\'s value, the center\'s override first', async () => {
    const t = (limits: Record<string, unknown>) => ({ id: tid, limits }) as unknown as TenantRecord;
    expect(await quotaLimits(t({}))).toEqual({ maxBytes: 300 * 1024 * 1024, maxCount: 300 });
    await subscribe();
    await setPlan({ siteMediaBytes: 50 * 1024 * 1024, siteMediaCount: 40 });
    bumpTenantLimits(tid);
    expect(await quotaLimits(t({}))).toEqual({ maxBytes: 50 * 1024 * 1024, maxCount: 40 });
    expect(await quotaLimits(t({ siteMediaCount: 7 }))).toEqual({ maxBytes: 50 * 1024 * 1024, maxCount: 7 });
  });
});
