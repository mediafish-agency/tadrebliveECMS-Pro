/**
 * The second Phase 10 review, HIGH (fix group F2): switching «حسب الباقة» (learning.byPlan) on cut, with no notice, every
 * center whose plan lacks «التعلّم» and that had no running grace — a Basic center whose 0018 grace had ended while the
 * switch was off (no reminder ever went out: they need byPlan), a trial kept on the Basic plan by 0018 (production's
 * aboelella), a Basic trial. Now the console's save gives each center it takes «التعلّم» from — in the same transaction —
 * a grace of max(its grace, its trial's end, the switch's day + 14) (platform/settings/learning-flip.ts), audited, on
 * its timeline; the T-14 / T-3 reminders then go out (a trial's too); the owner's page shows the grace; nobody else is
 * touched (founding, the Learning plan, a running grace, the listed exceptions, an ended center), and saving again gives
 * nothing more. On a throw-away platform database at 0018 through the real PlatformSettingsService.
 */
import { createTestPlatformDb, dropTestPlatformDb } from '../platform/platform-test-db.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { DEFAULT_PLATFORM_SETTINGS, addDays, cairoToday, learningAvailableFor, type LearningPlatformSetting } from '@ecms/shared';
import { dueReminders, type ReminderInput } from '../../src/commerce/lifecycle/reminder-plan.js';
import { planStateOf } from '../../src/commerce/subscriptions/plan-state.js';
import { bumpTenantLimits, tenantEntitlements } from '../../src/core/limits/limits.js';
import { runWithContext, type ReqCtx } from '../../src/core/tenancy/tenant-context.js';
import { platformDb } from '../../src/db/platform-db.js';
import { saasSubscriptions } from '../../src/db/platform.schema.js';
import { invalidateLearningSetting } from '../../src/learning/learning-state.js';
import { LEARNING_FLIP_NOTICE_DAYS } from '../../src/platform/settings/learning-flip.js';
import { PlatformSettingsService } from '../../src/platform/settings/platform-settings.service.js';
import { eq } from 'drizzle-orm';

const up = await createTestPlatformDb();
afterAll(async () => {
  if (up) await dropTestPlatformDb();
}, 60_000);

const q = async <T = Record<string, unknown>>(query: ReturnType<typeof sql>): Promise<T[]> => (await platformDb().execute(query)).rows as T[];
const one = async <T = Record<string, unknown>>(query: ReturnType<typeof sql>): Promise<T> => (await q<T>(query))[0]!;

let plans: Record<'standard' | 'learning' | 'founding', number>;
let seq = 0;
const today = cairoToday();
const notice = addDays(today, LEARNING_FLIP_NOTICE_DAYS);

async function center(o: {
  plan?: keyof typeof plans | null; state?: string; trialEndsAt?: string | null; periodEnd?: string | null; grace?: string | null;
} = {}): Promise<number> {
  seq++;
  const { id } = await one<{ id: number }>(sql`insert into tenants (slug, name_ar, status, db_name) values (${`flip${seq}`}, ${`مركز ${seq}`}, 'active', ${`ecms_t_flip${seq}`}) returning id`);
  if (o.plan === null) return Number(id);
  const plan = o.plan ?? 'standard';
  await platformDb().execute(sql`insert into subscriptions (tenant_id, plan_id, billing_mode, state, trial_ends_at, current_period_start, current_period_end, learning_grace_until)
    values (${id}, ${plans[plan]}, ${plan === 'founding' ? 'free' : 'invoice'}, ${o.state ?? 'active'}, ${o.trialEndsAt ?? null}::date,
      ${o.periodEnd ? addDays(o.periodEnd, -29) : null}::date, ${o.periodEnd ?? null}::date, ${o.grace ?? null}::date)`);
  bumpTenantLimits(Number(id));
  return Number(id);
}

const setting = (o: Partial<LearningPlatformSetting> = {}): LearningPlatformSetting => ({
  ...(DEFAULT_PLATFORM_SETTINGS.learning as LearningPlatformSetting), allCenters: true, tenantIds: [], byPlan: false, video: { allCenters: true, tenantIds: [] }, ...o,
});

const svc = new PlatformSettingsService();
const ctx: ReqCtx = {
  kind: 'platform', tenant: null, db: null, platformDb: platformDb(), lang: 'ar', host: 'ecms.localhost',
  user: { id: 7, name: 'owner', kind: 'platform', isOwner: true, roles: ['owner'], perms: new Set(['*']), teacherId: null, tokenVersion: 0 },
};
async function save(value: LearningPlatformSetting): Promise<void> {
  const cur = await runWithContext(ctx, () => svc.get('learning'));
  await runWithContext(ctx, () => svc.put('learning', { value, version: cur.version }));
  invalidateLearningSetting();
}
const graceOf = async (tenantId: number) => (await one<{ g: string | null }>(sql`select learning_grace_until::text as g from subscriptions where tenant_id = ${tenantId}`)).g;
const subOf = async (tenantId: number) => (await platformDb().select().from(saasSubscriptions).where(eq(saasSubscriptions.tenantId, tenantId)))[0]!;

beforeAll(async () => {
  if (!up) return;
  const rows = await q<{ id: number; code: string }>(sql`select id, code from plans where code in ('standard', 'learning', 'founding')`);
  plans = Object.fromEntries(rows.map((r) => [r.code, Number(r.id)])) as typeof plans;
  await save(setting());
});

describe.skipIf(!up)('the «حسب الباقة» switch gives the centers it takes «التعلّم» from a notice period', () => {
  it('each kind of center: who gets which grace, who is left alone; audited; reminders and the owner page follow; a second save adds nothing', async () => {
    const founding = await center({ plan: 'founding' });
    const learningTrial = await center({ plan: 'learning', state: 'trialing', trialEndsAt: addDays(today, 10) });
    const payingLearning = await center({ plan: 'learning', periodEnd: addDays(today, 20) });
    // production's aboelella: a trial kept on the Basic plan by 0018 (an initial order), its trial ending in 8 days
    const basicTrialSoon = await center({ plan: 'standard', state: 'trialing', trialEndsAt: addDays(today, 8) });
    // a Basic trial ending after the 14 days: kept until its end
    const basicTrialLate = await center({ plan: 'standard', state: 'trialing', trialEndsAt: addDays(today, 30) });
    const graceRunning = await center({ plan: 'standard', periodEnd: addDays(today, 40), grace: addDays(today, 40) });
    // a paying Basic center whose 0018 grace ended while the switch was off (no reminder went out)
    const graceEnded = await center({ plan: 'standard', periodEnd: addDays(today, 20), grace: addDays(today, -5) });
    const basicNew = await center({ plan: 'standard', periodEnd: addDays(today, 20) });
    // the second review's P1: a Learning trial that lapsed without paying is out of standing — it loses «التعلّم» too
    const lapsedTrial = await center({ plan: 'learning', state: 'past_due', trialEndsAt: addDays(today, -60) });
    const ended = await center({ plan: 'standard', state: 'ended', periodEnd: addDays(today, -60) });
    const listed = await center({ plan: 'standard', periodEnd: addDays(today, 20) });
    const noSubscription = await center({ plan: null });
    const all = [founding, learningTrial, payingLearning, basicTrialSoon, basicTrialLate, graceRunning, graceEnded, basicNew, lapsedTrial, ended, listed, noSubscription];
    const before = Object.fromEntries(await Promise.all(all.map(async (id) => [id, (await q<{ v: number }>(sql`select version as v from subscriptions where tenant_id = ${id}`))[0]?.v ?? null])));

    await save(setting({ byPlan: true, tenantIds: [listed] }));

    expect(await graceOf(basicTrialSoon)).toBe(notice); // the 14 days are later than its trial's end
    expect(await graceOf(basicTrialLate)).toBe(addDays(today, 30)); // its trial's end
    expect(await graceOf(graceEnded)).toBe(notice);
    expect(await graceOf(basicNew)).toBe(notice);
    expect(await graceOf(lapsedTrial)).toBe(notice);
    // untouched: they keep «التعلّم» anyway (founding, the Learning plan, a running grace, the list) or have nothing to lose
    expect(await graceOf(founding)).toBeNull();
    expect(await graceOf(learningTrial)).toBeNull();
    expect(await graceOf(payingLearning)).toBeNull();
    expect(await graceOf(graceRunning)).toBe(addDays(today, 40));
    expect(await graceOf(ended)).toBe(null);
    expect(await graceOf(listed)).toBeNull();
    for (const id of [founding, learningTrial, payingLearning, graceRunning, ended, listed]) {
      expect((await q<{ v: number }>(sql`select version as v from subscriptions where tenant_id = ${id}`))[0]!.v, `center ${id}`).toBe(before[id]);
    }

    // every center that had «التعلّم» keeps it today (the one without a subscription — none in production — cannot hold a grace)
    const s = setting({ byPlan: true, tenantIds: [listed] });
    for (const id of all.filter((x) => x !== ended && x !== noSubscription)) {
      expect(learningAvailableFor(s, id, await tenantEntitlements(id, { fresh: true })), `center ${id}`).toBe(true);
    }
    expect(learningAvailableFor(s, noSubscription, await tenantEntitlements(noSubscription, { fresh: true }))).toBe(false);
    // … and loses it the day after its grace
    expect(learningAvailableFor(s, basicNew, await tenantEntitlements(basicNew, { fresh: true, today: addDays(notice, 1) }))).toBe(false);

    // audited: a note on each timeline, a console audit row per center
    const granted = [basicTrialSoon, basicTrialLate, graceEnded, basicNew, lapsedTrial];
    const events = await q<{ tenant_id: number; actor: string; details: Record<string, unknown> }>(sql`select tenant_id, actor, details from subscription_events
      where kind = 'note' and reason = 'learning_grace_by_plan' order by tenant_id`);
    expect(events.map((e) => Number(e.tenant_id))).toEqual([...granted].sort((a, b) => a - b));
    expect(events.find((e) => Number(e.tenant_id) === graceEnded)).toMatchObject({ actor: 'admin:7', details: { until: notice, before: addDays(today, -5), day: today } });
    const audits = await q<{ tenant_id: number; details: Record<string, unknown> }>(sql`select tenant_id, details from platform_audit where action = 'learning.grace.by_plan' order by tenant_id`);
    expect(audits.map((a) => Number(a.tenant_id))).toEqual([...granted].sort((a, b) => a - b));

    // the reminders now go out: T-14 at once (the window [G−14, G−3) starts today), T-3 later — a trial's too
    for (const id of [basicNew, basicTrialSoon, lapsedTrial]) {
      const sub = await subOf(id);
      const input: ReminderInput = {
        sub: { state: sub.state, billingMode: sub.billingMode, trialEndsAt: sub.trialEndsAt, currentPeriodEnd: sub.currentPeriodEnd, graceEndsAt: null, readOnlyEndsAt: null, lockedEndsAt: null },
        live: null, paid: [], checkoutPossible: true,
        plans: { planLearning: false, renewalLearning: false, renewalPlan: 'standard', renewalStart: null, graceUntil: sub.learningGraceUntil, changes: [], byPlan: true },
      };
      const kinds = (d: string) => dueReminders(input, d).filter((r) => r.kind === 'subscription.learning_grace_ending').map((r) => r.key);
      expect(kinds(today), `center ${id}`).toEqual([`learning_grace_ending:${notice}:14`]);
      expect(kinds(addDays(notice, -2)), `center ${id}`).toEqual([`learning_grace_ending:${notice}:3`]);
      expect(kinds(addDays(notice, 1))).toEqual([]);
    }

    // the owner's page: byPlan on — the grace as it is
    const ps = await planStateOf(platformDb(), await subOf(basicNew), null, today, { byPlan: true });
    expect(ps).toMatchObject({ learningGraceUntil: notice, learningByPlan: true, entitlements: { learning: true, source: { learning: 'grace' }, graceUntil: notice } });

    // a second save (nothing new by plan) grants nothing more
    const count = (await one<{ n: number }>(sql`select count(*)::int as n from subscription_events where reason = 'learning_grace_by_plan'`)).n;
    await save(setting({ byPlan: true, tenantIds: [listed], video: { allCenters: false, tenantIds: [] } }));
    expect((await one<{ n: number }>(sql`select count(*)::int as n from subscription_events where reason = 'learning_grace_by_plan'`)).n).toBe(count);
  });

  it('re-review #1: a running grace shorter than the notice is extended to 14 days by the switch; a save that changes nothing by plan extends nothing; taking a listed Basic center off the list gives it the notice', async () => {
    await save(setting());
    const short = await center({ plan: 'standard', periodEnd: addDays(today, 20), grace: addDays(today, 2) });
    const shortTrial = await center({ plan: 'standard', state: 'trialing', trialEndsAt: addDays(today, 20), grace: addDays(today, 1) });
    await save(setting({ byPlan: true }));
    expect(await graceOf(short)).toBe(notice);
    expect(await graceOf(shortTrial)).toBe(addDays(today, 20));
    const [ev] = await q<{ details: Record<string, unknown> }>(sql`select e.details from subscription_events e join subscriptions s on s.id = e.subscription_id
      where s.tenant_id = ${short} and e.reason = 'learning_grace_by_plan'`);
    expect(ev!.details).toMatchObject({ until: notice, before: addDays(today, 2) });
    // byPlan stays ON: another save (the worker's settings) never touches a short grace
    const later = await center({ plan: 'standard', periodEnd: addDays(today, 20), grace: addDays(today, 3) });
    await save(setting({ byPlan: true, worker: { ...setting().worker, dayDuty: 0.25 } }));
    expect(await graceOf(later)).toBe(addDays(today, 3));
    // a Basic center taken off the list while «حسب الباقة» is on: the notice (the console's dialog says so)
    const listed = await center({ plan: 'standard', periodEnd: addDays(today, 20) });
    await save(setting({ byPlan: true, tenantIds: [listed] }));
    expect(await graceOf(listed)).toBeNull();
    await save(setting({ byPlan: true, tenantIds: [] }));
    expect(await graceOf(listed)).toBe(notice);
  });

  it('the owner\'s page while the switch is OFF: a running grace is the day «التعلّم» stays AT LEAST until (no stop announced); an ended one is not reported', async () => {
    await save(setting());
    const running = await center({ plan: 'standard', periodEnd: addDays(today, 20), grace: addDays(today, 9) });
    const past = await center({ plan: 'standard', periodEnd: addDays(today, 20), grace: addDays(today, -1) });
    const a = await planStateOf(platformDb(), await subOf(running), null, today, { byPlan: false });
    expect(a).toMatchObject({ learningGraceUntil: addDays(today, 9), learningByPlan: false, entitlements: { learning: false, source: { learning: 'none' }, graceUntil: null } });
    const b = await planStateOf(platformDb(), await subOf(past), null, today, { byPlan: false });
    expect(b).toMatchObject({ learningGraceUntil: null, learningByPlan: false });
    // the console (no byPlan): the stored facts
    expect(await planStateOf(platformDb(), await subOf(past), null, today)).toMatchObject({ learningGraceUntil: addDays(today, -1) });
    expect((await planStateOf(platformDb(), await subOf(past), null, today)).learningByPlan).toBeUndefined();
    // switching on later: both get the 14 days at least (re-review #1: a running grace of 9 days is extended too)
    await save(setting({ byPlan: true }));
    expect(await graceOf(running)).toBe(notice);
    expect(await graceOf(past)).toBe(notice);
  });
});
