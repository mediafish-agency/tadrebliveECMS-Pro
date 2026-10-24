/**
 * Phase 10 B2 — EVERY reader of «التعلّم»'s availability goes through THE rule (learning-state.ts availabilityOf;
 * docs/PHASE10-PLANS-PLAN.md §3.2, §8 «a reader bypasses the entitlements»; CONTRACTS «Phase 10 — step 0» Rules 1), on
 * the video specs' world (center 1: its platform row, a subscription per case, the portal open, «التعلّم» switched on by
 * the owner, the fake bucket + CDN):
 *   the staff gate (/api/learning/*), the settings' availability, the boot flags (learningState), the portal's study
 *   settings, the site's `/learn` catalog (siteLearnOpen), playback's recheck, the video queue's wait reason, the video
 *   upload's learn_video_off, the worker's claim and the repair sweep (by entitlement in SQL), the console's site marking
 *   when the setting is saved, the CMS seed's video gate.
 * byPlan OFF: a Basic center reads exactly as in Phase 9 (the setting alone: every reader on with allCenters). ON: Basic
 * off; the Learning plan, the grace (through its last day), a pending paid plan from its day and the listed exceptions
 * on; a plan with «التعلّم» but no protected video: video off everywhere.
 */
import { VIDEO_WORKER_TOKEN } from './video-env.js';
import { ADMIN_DB as _adminDb } from '../portal/admin-db.js';
import { openLearnWorld, setLearning, setPortal } from './authoring-harness.js';
import { insertTenantRows, startVideoApp, startVideoBucket, stopVideoBucket, type VideoApp } from './video-harness.js';
import { randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, type TestContext } from 'vitest';
import { DEFAULT_PLATFORM_SETTINGS, learningVideoAny, type LearningPlatformSetting } from '@ecms/shared';
import { siteLearnOpen } from '../../src/cms/center/public-learn.js';
import { seedGatesOf } from '../../src/cms/seed/gates.js';
import { putSetting } from '../../src/commerce/settings/platform-settings.js';
import { bumpTenantLimits } from '../../src/core/limits/limits.js';
import { runWithContext, type ReqCtx } from '../../src/core/tenancy/tenant-context.js';
import { platformDb } from '../../src/db/platform-db.js';
import { LearningAuthoringModule } from '../../src/learning/authoring/learning-authoring.module.js';
import { learningBootFlags, learningState, learningVideoOfferedAny } from '../../src/learning/learning-state.js';
import { LearningMediaService } from '../../src/learning/media/media.service.js';
import { LearningVideoModule } from '../../src/learning/video/learning-video.module.js';
import { PlayService } from '../../src/learning/video/play.service.js';
import type { PlaySession } from '../../src/learning/video/play-sessions.js';
import { VideoJobs, videoWaitReason } from '../../src/learning/video/video-jobs.js';
import { PlatformSettingsService } from '../../src/platform/settings/platform-settings.service.js';
import { studySettingsFor } from '../../src/portal/data/access.service.js';
import { FakeWorker } from '../fakes/fake-worker.js';
import type { FakeS3Servers } from '../fakes/fake-s3.js';

void _adminDb;
const world = await openLearnWorld();
let h: VideoApp | undefined;
let s3: FakeS3Servers;
let fw: FakeWorker;
const need = (t: TestContext) => { if (!h) t.skip(); };
const pq = async <T = Record<string, unknown>>(query: ReturnType<typeof sql>): Promise<T[]> => (await platformDb().execute(query)).rows as T[];

let plans: Record<string, number> = {};
const cairoDay = async (offsetDays: number) => (await pq<{ d: string }>(sql`select ((now() at time zone 'Africa/Cairo')::date + ${offsetDays}::int)::text as d`))[0]!.d;

const setting = (o: Partial<LearningPlatformSetting> = {}): LearningPlatformSetting => ({
  ...(DEFAULT_PLATFORM_SETTINGS.learning as LearningPlatformSetting), allCenters: true, tenantIds: [], byPlan: false, video: { allCenters: true, tenantIds: [] }, ...o,
});
const useSetting = (s: LearningPlatformSetting) => putSetting('learning', s, platformDb());

/** Center 1's subscription (platform), the cache dropped as B1 does after every change. */
async function subscribe(plan: string | null, o: { grace?: string | null; pending?: { plan: string; from: string } | null; state?: string } = {}): Promise<void> {
  await platformDb().execute(sql`delete from subscriptions where tenant_id = 1`);
  if (plan) {
    await platformDb().execute(sql`insert into subscriptions (tenant_id, plan_id, billing_mode, state, learning_grace_until, pending_plan_id, pending_from)
      values (1, ${plans[plan]!}, ${plan === 'founding' ? 'free' : 'invoice'}, ${o.state ?? 'active'}, ${o.grace ?? null}::date,
        ${o.pending ? plans[o.pending.plan]! : null}, ${o.pending?.from ?? null}::date)`);
  }
  bumpTenantLimits(1);
}

const staffSession = (): PlaySession => ({ sid: 's1', tenant: world.tenant, studentId: null, staffUserId: world.users.owner, lessonId: null } as unknown as PlaySession);

/** Every reader's answer for center 1. */
async function readers() {
  const token = h!.staff(world.users.owner);
  const gate = await h!.call('GET', '/api/learning/usage', { token });
  const settings = await h!.call('GET', '/api/learning/settings', { token });
  const state = await learningState(world.db, world.tenant);
  return {
    gate: gate.status === 200 ? 200 : gate.code,
    availability: settings.status === 200 ? { platform: settings.body.availability.platform, video: settings.body.availability.video } : settings.code,
    boot: learningBootFlags(state) ?? null,
    portal: (await studySettingsFor(world.db, 1)) !== null,
    site: await siteLearnOpen(world.db, 1, platformDb()),
    play: (await h!.app.get(PlayService).recheckAccess(world.tenant, [staffSession()])).length ? 'ended' : 'kept',
    wait: await videoWaitReason(1),
  };
}

const ON = { gate: 200, availability: { platform: true, video: true }, boot: { available: true, video: true, app: true }, portal: true, site: true, play: 'kept', wait: null };
const OFF = { gate: 'learn_disabled', availability: 'learn_disabled', boot: null, portal: false, site: false, play: 'ended', wait: 'off' };
const NO_VIDEO = { gate: 200, availability: { platform: true, video: false }, boot: { available: true, video: false, app: true }, portal: true, site: true, play: 'ended', wait: 'off' };

beforeAll(async () => {
  if (!world.up) return;
  await insertTenantRows();
  s3 = await startVideoBucket();
  h = await startVideoApp(world, { imports: [LearningAuthoringModule, LearningVideoModule] });
  await setPortal(world, true);
  await setLearning(world, { listed: true, video: true, enabled: true });
  fw = new FakeWorker({ api: h.base, token: VIDEO_WORKER_TOKEN, workerId: 'vps1', headers: { 'x-test-host': 'platform' } });
  plans = Object.fromEntries((await pq<{ id: number; code: string }>(sql`select id, code from plans`)).map((p) => [p.code, Number(p.id)]));
  // a plan with «التعلّم» and no protected video
  const [p] = await pq<{ id: number }>(sql`insert into plans (code, name, entitlements) values ('lrnonly', '{"ar":"التعلّم فقط","en":"Learning only"}'::jsonb, '{"learning": true}'::jsonb) returning id`);
  plans['lrnonly'] = Number(p!.id);
});

afterAll(async () => {
  await h?.close();
  stopVideoBucket();
  await s3?.close();
  if (world.up) await world.end();
}, 120_000);

beforeEach(async () => {
  if (!world.up) return;
  h?.app.get(LearningMediaService).resetRateForTests();
  await useSetting(setting());
  await subscribe(null);
  await platformDb().execute(sql`delete from learning_jobs; delete from learning_workers; delete from site_refresh_queue; delete from site_publications`);
  await world.db.execute(sql`delete from lrn_lessons; delete from lrn_media_keys; delete from lrn_media`);
});

describe.skipIf(!world.up)('every reader: byPlan off = Phase 9, on = by plan', () => {
  it('byPlan off: a Basic center (and one without a subscription) has everything the setting gives — exactly Phase 9', async (t) => {
    need(t);
    await subscribe('standard');
    expect(await readers()).toEqual(ON);
    await subscribe(null);
    expect(await readers()).toEqual(ON);
    // the setting alone still decides: video listed for nobody → video off; the kill switch → off
    await useSetting(setting({ video: { allCenters: false, tenantIds: [] } }));
    expect(await readers()).toEqual(NO_VIDEO);
    await useSetting(setting({ allCenters: false, video: { allCenters: false, tenantIds: [] } }));
    expect(await readers()).toEqual(OFF);
  });

  it('byPlan on: Basic off; the Learning plan, founding and a Learning trial on; no subscription off (fail closed)', async (t) => {
    need(t);
    await useSetting(setting({ byPlan: true }));
    await subscribe('standard');
    expect(await readers()).toEqual(OFF);
    await subscribe('learning');
    expect(await readers()).toEqual(ON);
    await subscribe('learning', { state: 'trialing' });
    expect(await readers()).toEqual(ON);
    await subscribe('founding');
    expect(await readers()).toEqual(ON);
    await subscribe(null);
    expect(await readers()).toEqual(OFF);
  });

  it('byPlan on: the grace through its last day (not the day after); a pending Learning plan from its day; the listed exceptions always', async (t) => {
    need(t);
    await useSetting(setting({ byPlan: true }));
    await subscribe('standard', { grace: await cairoDay(0) });
    expect(await readers()).toEqual(ON);
    await subscribe('standard', { grace: await cairoDay(-1) });
    expect(await readers()).toEqual(OFF);
    await subscribe('standard', { pending: { plan: 'learning', from: await cairoDay(1) } });
    expect(await readers()).toEqual(OFF);
    await subscribe('standard', { pending: { plan: 'learning', from: await cairoDay(0) } });
    expect(await readers()).toEqual(ON);
    // a paid downgrade to Basic from today: off (data kept)
    await subscribe('learning', { pending: { plan: 'standard', from: await cairoDay(0) } });
    expect(await readers()).toEqual(OFF);
    // listed: «التعلّم» whatever the plan; protected video only when listed for it too (its plan has none)
    await subscribe('standard');
    await useSetting(setting({ byPlan: true, tenantIds: [1] }));
    expect(await readers()).toEqual(NO_VIDEO);
    await useSetting(setting({ byPlan: true, tenantIds: [1], video: { allCenters: true, tenantIds: [1] } }));
    expect(await readers()).toEqual(ON);
  });

  it('byPlan on: a plan with «التعلّم» but no protected video — video off everywhere, a video upload 409 learn_video_off', async (t) => {
    need(t);
    await useSetting(setting({ byPlan: true }));
    await subscribe('lrnonly');
    expect(await readers()).toEqual(NO_VIDEO);
    const r = await h!.call('POST', '/api/learning/uploads', { token: h!.staff(world.users.owner), body: { kind: 'video', name: 'a.mp4', bytes: 4096, mime: 'video/mp4' } });
    expect(r).toMatchObject({ status: 409, code: 'learn_video_off' });
    await subscribe('learning');
    expect((await h!.call('POST', '/api/learning/uploads', { token: h!.staff(world.users.owner), body: { kind: 'video', name: 'a.mp4', bytes: 4096, mime: 'video/mp4' } })).status).toBe(200);
  });
});

describe.skipIf(!world.up)('the video worker and the jobs: by entitlement in SQL', () => {
  async function queuedVideo(): Promise<number> {
    const token = h!.staff(world.users.owner);
    const start = await h!.call('POST', '/api/learning/uploads', { token, body: { kind: 'video', name: 'lecture.mp4', bytes: 4096, mime: 'video/mp4' } });
    expect(start.status, JSON.stringify(start.body)).toBe(200);
    const body = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), randomBytes(4096 - 12)]);
    expect((await fetch(start.body.url, { method: 'PUT', headers: start.body.headers, body })).status).toBe(200);
    expect((await h!.call('POST', `/api/learning/uploads/${start.body.mediaId}/complete`, { token, body: { parts: [] } })).status).toBe(200);
    return start.body.mediaId as number;
  }

  it('the claim skips a job of a center whose plan lost protected video; the repair sweep lists the centers by entitlement', async (t) => {
    need(t);
    await useSetting(setting({ byPlan: true }));
    await subscribe('learning');
    const id = await queuedVideo();
    expect((await pq<{ status: string }>(sql`select status from learning_jobs where media_id = ${id}`))[0]).toMatchObject({ status: 'queued' });
    const jobs = h!.app.get(VideoJobs);
    expect((await jobs.repairSweep()).centers).toBe(1);
    // downgraded (Basic): the queued job waits, unclaimed; the sweep still visits the center (its live job)
    await subscribe('standard');
    expect((await fw.claim()).status).toBe(204);
    expect((await jobs.repairSweep()).centers).toBe(1);
    await platformDb().execute(sql`update learning_jobs set status = 'cancelled' where media_id = ${id}`);
    expect((await jobs.repairSweep()).centers).toBe(0);
    await platformDb().execute(sql`update learning_jobs set status = 'queued' where media_id = ${id}`);
    // the grace: claimed again
    await subscribe('standard', { grace: await cairoDay(0) });
    expect((await fw.claim()).status).toBe(200);
    // byPlan off: Phase 9's list (video.allCenters: every active center — centers 1 and 2 of this world share one database)
    await platformDb().execute(sql`delete from learning_jobs`);
    await world.db.execute(sql`update lrn_media set status = 'uploaded' where id = ${id}`);
    await subscribe('standard');
    await useSetting(setting({ byPlan: false }));
    expect((await jobs.repairSweep())).toMatchObject({ centers: 2 });
    expect((await fw.claim()).status).toBe(200);
    // listed: the list only
    await platformDb().execute(sql`delete from learning_jobs`);
    await world.db.execute(sql`update lrn_media set status = 'uploaded' where id = ${id}`);
    await useSetting(setting({ byPlan: false, video: { allCenters: false, tenantIds: [1] } }));
    expect((await jobs.repairSweep())).toMatchObject({ centers: 1, enqueued: 1 });
  });
});

describe.skipIf(!world.up)('the console\'s save of `learning`: the published sites whose availability changes', () => {
  it('switching «حسب الباقة» on marks the site of a center it takes «التعلّم» from (its catalog goes); a Learning center\'s — and, since the second review (F2), a Basic center\'s, which gets a notice period instead — is left alone; off again marks it back', async (t) => {
    need(t);
    await platformDb().execute(sql`insert into site_publications (tenant_id, published, payload) values (1, true, '{}'::jsonb), (2, true, '{}'::jsonb)`);
    await subscribe('standard');
    const svc = new PlatformSettingsService();
    const c: ReqCtx = {
      kind: 'platform', tenant: null, db: null, platformDb: platformDb(), lang: 'ar', host: 'ecms.localhost',
      user: { id: 1, name: 'owner', kind: 'platform', isOwner: true, roles: ['owner'], perms: new Set(['*']), teacherId: null, tokenVersion: 0 },
    };
    const save = async (value: LearningPlatformSetting) => {
      const cur = await runWithContext(c, () => svc.get('learning'));
      await runWithContext(c, () => svc.put('learning', { value, version: cur.version }));
      await new Promise((r) => setTimeout(r, 200));
      const rows = await pq<{ tenant_id: number }>(sql`select tenant_id from site_refresh_queue order by tenant_id`);
      await platformDb().execute(sql`delete from site_refresh_queue`);
      return rows.map((r) => Number(r.tenant_id));
    };
    // center 2 has no subscription: it loses «التعلّم» at once; center 1 (Basic) keeps it until its notice period ends
    // (F2: platform/settings/learning-flip.ts — its site is marked by the tick's grace edge then)
    expect(await save(setting({ byPlan: true }))).toEqual([2]);
    expect(Number((await pq<{ n: number }>(sql`select count(*)::int as n from subscriptions where tenant_id = 1 and learning_grace_until is not null`))[0]!.n)).toBe(1);
    expect(await save(setting({ byPlan: false }))).toEqual([2]);
    // an ended Basic center has no access left: no notice period, its site is marked
    await subscribe('standard', { state: 'ended' });
    expect(await save(setting({ byPlan: true }))).toEqual([1, 2]);
    expect(await save(setting({ byPlan: false }))).toEqual([1, 2]);
    await subscribe('learning');
    expect(await save(setting({ byPlan: true }))).toEqual([2]);
    expect(await save(setting({ byPlan: true, tenantIds: [2] }))).toEqual([2]);
    // back to the list alone (byPlan off after): center 2 is no longer listed
    expect(await save(setting({ byPlan: false, allCenters: false, tenantIds: [1] }))).toEqual([2]);
  });
});

describe.skipIf(!world.up)('the CMS seed\'s video gate', () => {
  it('byPlan off: learningVideoAny of the setting; on: a center whose plan (or listing) gives protected video, else held — and held without the answer', async (t) => {
    need(t);
    const apps = { mobile: { allCenters: false, tenantIds: [] } } as never;
    const off = setting({ video: { allCenters: true, tenantIds: [] } });
    expect(seedGatesOf(apps, false, off, false).has('video')).toBe(learningVideoAny(off));
    expect(seedGatesOf(apps, false, off, false).has('video')).toBe(true);
    const on = setting({ byPlan: true });
    await subscribe('standard');
    await platformDb().execute(sql`update tenants set status = 'archived' where id = 2`);
    try {
      expect(await learningVideoOfferedAny(on)).toBe(false);
      expect(seedGatesOf(apps, false, on, false, await learningVideoOfferedAny(on)).has('video')).toBe(false);
      await subscribe('learning');
      expect(await learningVideoOfferedAny(on)).toBe(true);
      expect(seedGatesOf(apps, false, on, false, await learningVideoOfferedAny(on)).has('video')).toBe(true);
      // without the caller's answer the gate stays closed (fail closed: the claims rule)
      expect(seedGatesOf(apps, false, on, false).has('video')).toBe(false);
      // a listed exception gives it whatever the plan
      await subscribe('standard');
      const listed = setting({ byPlan: true, allCenters: false, tenantIds: [1], video: { allCenters: false, tenantIds: [1] } });
      expect(await learningVideoOfferedAny(listed)).toBe(true);
      expect(seedGatesOf(apps, false, on, true).has('video')).toBe(true); // --include-video-content
    } finally {
      await platformDb().execute(sql`update tenants set status = 'active' where id = 2`);
    }
  });
});
