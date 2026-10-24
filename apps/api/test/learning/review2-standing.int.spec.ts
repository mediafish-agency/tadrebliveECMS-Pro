/**
 * The second Phase 10 review, security P1 (fix group F2): with «حسب الباقة» (learning.byPlan) ON, a trial that lapsed
 * WITHOUT ever paying (past_due / read_only, no paid period) kept the Learning plan's «التعلّم», protected video and its
 * packs — the entitlement read plan_id only, never the subscription's state. Now the plan's entitlements and the packs
 * apply only in standing (@ecms/shared saasPlanInStanding: trialing / active, or past_due / read_only after a paid
 * period; founding always) — over HTTP with the real guards: the lapsed trial answers learn_disabled like a Basic center,
 * its packs no longer raise the limit (with byPlan OFF, where «التعلّم» stays on for it, the limit is the base), and a
 * centre in its payment grace after a PAID period keeps both.
 */
import { VIDEO_WORKER_TOKEN } from './video-env.js';
import { ADMIN_DB as _adminDb } from '../portal/admin-db.js';
import { openLearnWorld, setPortal } from './authoring-harness.js';
import { insertTenantRows, startVideoApp, startVideoBucket, stopVideoBucket, type VideoApp } from './video-harness.js';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_PLATFORM_SETTINGS, type LearningPlatformSetting } from '@ecms/shared';
import { putSetting } from '../../src/commerce/settings/platform-settings.js';
import { bumpTenantLimits } from '../../src/core/limits/limits.js';
import { platformDb } from '../../src/db/platform-db.js';
import { LearningAuthoringModule } from '../../src/learning/authoring/learning-authoring.module.js';
import { invalidateLearningSetting } from '../../src/learning/learning-state.js';
import { LearningVideoModule } from '../../src/learning/video/learning-video.module.js';
import type { FakeS3Servers } from '../fakes/fake-s3.js';

void _adminDb;
void VIDEO_WORKER_TOKEN;
const world = await openLearnWorld();
let h: VideoApp | undefined;
let s3: FakeS3Servers;
const pq = async <T = Record<string, unknown>>(q: ReturnType<typeof sql>): Promise<T[]> => (await platformDb().execute(q)).rows as T[];
let plans: Record<string, number> = {};
let packId = 0;
const GiB = 1024 ** 3;

const learning = (byPlan: boolean): LearningPlatformSetting => ({
  ...(DEFAULT_PLATFORM_SETTINGS.learning as LearningPlatformSetting), allCenters: true, tenantIds: [], byPlan, video: { allCenters: true, tenantIds: [] },
});

async function setByPlan(on: boolean): Promise<void> {
  await putSetting('learning', learning(on), platformDb());
  invalidateLearningSetting();
}

async function sub(plan: string, state: string, o: { trialEndsAt?: string | null; periodStart?: string | null; periodEnd?: string | null; packs?: number } = {}): Promise<void> {
  await platformDb().execute(sql`delete from subscriptions where tenant_id = 1`);
  const [s] = await pq<{ id: number }>(sql`insert into subscriptions (tenant_id, plan_id, billing_mode, state, trial_ends_at, current_period_start, current_period_end)
    values (1, ${plans[plan]!}, 'invoice', ${state}, ${o.trialEndsAt ?? null}::date, ${o.periodStart ?? null}::date, ${o.periodEnd ?? null}::date) returning id`);
  if (o.packs) await platformDb().execute(sql`insert into subscription_addons (subscription_id, tenant_id, addon_id, quantity) values (${s!.id}, 1, ${packId}, ${o.packs})`);
  bumpTenantLimits(1);
}

beforeAll(async () => {
  if (!world.up) return;
  await insertTenantRows();
  s3 = await startVideoBucket();
  h = await startVideoApp(world, { imports: [LearningAuthoringModule, LearningVideoModule] });
  await setPortal(world, true);
  await world.db.execute(sql`update lrn_settings set processor_notice_version = 1, processor_notice_accepted_at = now(), enabled = true`);
  plans = Object.fromEntries((await pq<{ id: number; code: string }>(sql`select id, code from plans`)).map((p) => [p.code, Number(p.id)]));
  packId = Number((await pq<{ id: number }>(sql`select id from addons where code = 'learning_storage_5gb'`))[0]!.id);
});

afterAll(async () => {
  await h?.close();
  stopVideoBucket();
  await s3?.close();
  if (world.up) await world.end();
}, 120_000);

describe.skipIf(!world.up)('second review P1: the plan and its packs follow the subscription\'s standing', () => {
  it('byPlan ON: a lapsed never-paid trial has no «التعلّم» (like a paying Basic center); its payment grace after a PAID period keeps it with its packs', async () => {
    await setByPlan(true);
    const token = h!.staff(world.users.owner);
    // a paying Basic center: no «التعلّم» with byPlan on (the control)
    await sub('standard', 'active', { periodStart: '2026-10-01', periodEnd: '2026-10-31' });
    expect((await h!.call('GET', '/api/learning/usage', { token })).code).toBe('learn_disabled');
    // a trial that ended 60 days ago and NEVER paid (past_due — full access while enforcement is off — or read_only)
    for (const state of ['past_due', 'read_only']) {
      await sub('learning', state, { trialEndsAt: '2026-08-25', packs: 3 });
      const r = await h!.call('GET', '/api/learning/usage', { token });
      expect({ state, code: r.code }).toEqual({ state, code: 'learn_disabled' });
    }
    // the payment grace after a PAID period: the plan and its packs still apply
    await sub('learning', 'past_due', { periodStart: '2026-09-01', periodEnd: '2026-09-30', packs: 3 });
    const paid = await h!.call('GET', '/api/learning/usage', { token });
    expect(paid.status).toBe(200);
    expect(paid.body.storage.limit).toBe(20 * GiB);
    const st = await h!.call('GET', '/api/learning/settings', { token });
    expect(st.body.availability).toMatchObject({ platform: true, video: true });
    // a running trial: the Learning plan
    await sub('learning', 'trialing', { trialEndsAt: '2099-01-01' });
    expect((await h!.call('GET', '/api/learning/usage', { token })).status).toBe(200);
  });

  it('byPlan OFF («التعلّم» from the setting): the lapsed trial keeps «التعلّم» but its packs no longer count — the base limit only', async () => {
    await setByPlan(false);
    const token = h!.staff(world.users.owner);
    await sub('learning', 'past_due', { trialEndsAt: '2026-08-25', packs: 3 });
    const r = await h!.call('GET', '/api/learning/usage', { token });
    expect(r.status).toBe(200);
    expect(r.body.storage).toMatchObject({ limit: 5 * GiB, source: 'plan' });
    await sub('learning', 'active', { periodStart: '2026-10-01', periodEnd: '2026-10-31', packs: 3 });
    expect((await h!.call('GET', '/api/learning/usage', { token })).body.storage).toMatchObject({ limit: 20 * GiB, source: 'addon' });
  });
});
